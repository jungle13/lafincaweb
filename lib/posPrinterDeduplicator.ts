/**
 * Motor puro de clave canónica, deduplicación de impresoras y re-mapeo seguro de cajas.
 * CERO imports de React ni `next/*` para reutilización directa en Web, Desktop Tauri y APK Android.
 */

export interface PrinterDeviceLike {
  id: string;
  nombre?: string | null;
  tipo?: string | null;
  conexion?: string | null;
  direccion?: string | null;
  port_name?: string | null;
  is_network_port?: boolean | null;
  caja_host_usb_id?: string | null;
  host_ip_lan?: string | null;
  caja_asignada_id?: string | null;
  rol_uso?: string | null;
  ancho_papel?: number | null;
  tiene_monedero_rj11?: boolean | null;
  nombre_monedero?: string | null;
  modelo_hardware?: string | null;
  modelo_monedero?: string | null;
  es_contingencia_cocina?: boolean | null;
  estado_conexion?: string | null;
  activo?: boolean | null;
  created_at?: string | null;
  ultima_deteccion_at?: string | null;
}

export interface CajaPrinterRefLike {
  id: string;
  nombre?: string | null;
  es_principal?: boolean | null;
  tipo_terminal?: string | null;
  ip_local?: string | null;
  impresora_recibos_id?: string | null;
  impresora_comandas_id?: string | null;
  monedero_dispositivo_id?: string | null;
}

export interface DeduplicatePrintersResult<
  D extends PrinterDeviceLike = PrinterDeviceLike,
  C extends CajaPrinterRefLike = CajaPrinterRefLike,
> {
  dispositivos: D[];
  cajas: C[];
  removedIds: string[];
  remappedIds: Record<string, string>;
}

const IPV4_REGEX = /(?:^|[^\d.])((?:25[0-5]|2[0-4]\d|1?\d?\d)(?:\.(?:25[0-5]|2[0-4]\d|1?\d?\d)){3})(?:$|[^\d.])/;
const IPV4_WITH_OPTIONAL_PORT_REGEX =
  /^((?:25[0-5]|2[0-4]\d|1?\d?\d)(?:\.(?:25[0-5]|2[0-4]\d|1?\d?\d)){3})(?::(\d{1,5}))?$/;

/** Extrae una dirección IPv4 válida desde cadenas como `192.168.1.200:9100`, `IP_192.168.1.200` o `192.168.1.200_1`. */
export function extractIpv4(raw?: string | null): string | null {
  if (!raw) return null;
  const trimmed = String(raw).trim();
  const match = IPV4_REGEX.exec(trimmed);
  return match ? match[1] : null;
}

function isUsbPrefix(direccion: string): boolean {
  const low = direccion.toLowerCase();
  return low.startsWith('usb:') || low.startsWith('win:') || low.startsWith('spool:');
}

function stripUsbPrefix(direccion: string): string {
  const low = direccion.toLowerCase();
  if (low.startsWith('usb:')) return direccion.slice(4);
  if (low.startsWith('win:')) return direccion.slice(4);
  if (low.startsWith('spool:')) return direccion.slice(6);
  return direccion;
}

function isSyntheticLocalId(id?: string | null): boolean {
  return String(id || '').startsWith('local-dev-');
}

function parseTimestampMs(raw?: string | null): number {
  if (!raw) return Number.MAX_SAFE_INTEGER;
  const ms = Date.parse(raw);
  return Number.isFinite(ms) ? ms : Number.MAX_SAFE_INTEGER;
}

/**
 * Construye la clave canónica única de una impresora para impedir duplicados:
 * - Red TCP/IP (`LAN_9100` o IPv4[:puerto]): `tcp:<ipv4>:<puerto_default_9100>`
 * - Windows Spooler en puerto de red (`is_network_port === true` con IPv4 en `port_name`): `tcp:<ipv4>:9100`
 * - USB / Spooler local (`USB_WINDOWS` o prefijos `usb:`/`win:`/`spool:`): `usb:<caja_host_usb_id || 'legacy'>:<queue_name_trim_lowercase>`
 */
export function buildCanonicalPrinterKey(dev: PrinterDeviceLike): string {
  const rawDireccion = String(dev.direccion || '').trim();
  const rawConexion = String(dev.conexion || '').trim().toUpperCase();
  const rawPortName = String(dev.port_name || '').trim();

  // 1. Windows Spooler sobre puerto de red con IPv4 extraíble -> misma identidad canónica TCP :9100
  if (dev.is_network_port === true && rawPortName) {
    const portIp = extractIpv4(rawPortName);
    if (portIp) {
      return `tcp:${portIp}:9100`;
    }
  }

  // 2. Red TCP/IP explícita (`LAN_9100`) o dirección IPv4[:puerto] sin prefijo USB
  if (rawDireccion && !isUsbPrefix(rawDireccion)) {
    const tcpMatch = IPV4_WITH_OPTIONAL_PORT_REGEX.exec(rawDireccion);
    if (tcpMatch) {
      const ip = tcpMatch[1];
      const port = tcpMatch[2] ? Number(tcpMatch[2]) : 9100;
      return `tcp:${ip}:${Number.isFinite(port) && port > 0 ? port : 9100}`;
    }
    if (rawConexion === 'LAN_9100') {
      const ip = extractIpv4(rawDireccion);
      if (ip) {
        const afterColon = rawDireccion.split(':')[1];
        const parsedPort = afterColon ? Number(afterColon) : 9100;
        const port = Number.isFinite(parsedPort) && parsedPort > 0 && parsedPort <= 65535 ? parsedPort : 9100;
        return `tcp:${ip}:${port}`;
      }
      return `tcp:${rawDireccion.toLowerCase()}`;
    }
  }

  // 3. USB / Spooler Windows local
  if (rawConexion === 'USB_WINDOWS' || isUsbPrefix(rawDireccion)) {
    const hostKey = String(dev.caja_host_usb_id || '').trim() || 'legacy';
    const queueRaw = isUsbPrefix(rawDireccion)
      ? stripUsbPrefix(rawDireccion)
      : rawDireccion || String(dev.nombre || '');
    const queueNorm = queueRaw.trim().toLowerCase();
    return `usb:${hostKey}:${queueNorm}`;
  }

  // 4. Fallback estable para otros periféricos (KDS, HID, etc.)
  const tipoNorm = String(dev.tipo || 'DEVICE').trim().toUpperCase();
  const dirNorm = rawDireccion.toLowerCase() || String(dev.nombre || '').trim().toLowerCase();
  return `${tipoNorm}:${rawConexion || 'GEN'}:${dirNorm}`;
}

/**
 * Deduplica impresoras por clave canónica (incluyendo colapso Spooler `is_network_port` + TCP `:9100`),
 * conserva la fila ganadora priorizando referencias activas en `pos_cajas`, re-apunta todas las
 * asignaciones desde IDs duplicados hacia el ID ganador y descarta `local-dev-*` redundantes.
 */
export function deduplicatePrintersAndRemapCajas<
  D extends PrinterDeviceLike = PrinterDeviceLike,
  C extends CajaPrinterRefLike = CajaPrinterRefLike,
>(dispositivos: D[], cajas: C[]): DeduplicatePrintersResult<D, C> {
  if (!Array.isArray(dispositivos) || dispositivos.length === 0) {
    return { dispositivos: [], cajas: Array.isArray(cajas) ? [...cajas] : [], removedIds: [], remappedIds: {} };
  }

  // Conjunto de IDs actualmente referenciados por al menos una caja
  const referencedIds = new Set<string>();
  for (const c of cajas || []) {
    if (c.impresora_recibos_id) referencedIds.add(String(c.impresora_recibos_id));
    if (c.impresora_comandas_id) referencedIds.add(String(c.impresora_comandas_id));
    if (c.monedero_dispositivo_id) referencedIds.add(String(c.monedero_dispositivo_id));
  }

  // Índice IPv4 -> clave TCP existente para fusionar registros Spooler con IP aunque falte `is_network_port`
  const tcpKeyByIpv4 = new Map<string, string>();
  for (const dev of dispositivos) {
    const key = buildCanonicalPrinterKey(dev);
    if (key.startsWith('tcp:')) {
      const ip = extractIpv4(key);
      if (ip && !tcpKeyByIpv4.has(ip)) {
        tcpKeyByIpv4.set(ip, key);
      }
    }
  }

  // Agrupar dispositivos por clave canónica
  const groups = new Map<string, Array<{ dev: D; idx: number }>>();
  dispositivos.forEach((dev, idx) => {
    let key = buildCanonicalPrinterKey(dev);
    if (!key.startsWith('tcp:') && dev.is_network_port === true && dev.port_name) {
      const portIp = extractIpv4(dev.port_name);
      if (portIp && tcpKeyByIpv4.has(portIp)) {
        key = tcpKeyByIpv4.get(portIp)!;
      }
    }
    const list = groups.get(key);
    if (list) {
      list.push({ dev, idx });
    } else {
      groups.set(key, [{ dev, idx }]);
    }
  });

  const remappedIds: Record<string, string> = {};
  const removedIds: string[] = [];
  const winners: D[] = [];

  for (const entries of Array.from(groups.values())) {
    if (entries.length === 1) {
      winners.push(entries[0].dev);
      continue;
    }

    // Ordenar candidatos para elegir la fila ganadora:
    // 1. Real (!local-dev-*) sobre sintética
    // 2. Referenciada en pos_cajas sobre huérfana
    // 3. Activa sobre inactiva
    // 4. Más antigua (created_at / ultima_deteccion_at)
    // 5. Orden original
    const sorted = [...entries].sort((a, b) => {
      const aSynth = isSyntheticLocalId(a.dev.id) ? 1 : 0;
      const bSynth = isSyntheticLocalId(b.dev.id) ? 1 : 0;
      if (aSynth !== bSynth) return aSynth - bSynth;

      const aRef = referencedIds.has(String(a.dev.id)) ? 0 : 1;
      const bRef = referencedIds.has(String(b.dev.id)) ? 0 : 1;
      if (aRef !== bRef) return aRef - bRef;

      const aActive = a.dev.activo !== false ? 0 : 1;
      const bActive = b.dev.activo !== false ? 0 : 1;
      if (aActive !== bActive) return aActive - bActive;

      const aTs = parseTimestampMs(a.dev.created_at || a.dev.ultima_deteccion_at);
      const bTs = parseTimestampMs(b.dev.created_at || b.dev.ultima_deteccion_at);
      if (aTs !== bTs) return aTs - bTs;

      return a.idx - b.idx;
    });

    const winner = { ...sorted[0].dev };
    const losers = sorted.slice(1).map((e) => e.dev);

    for (const loser of losers) {
      const loserId = String(loser.id || '').trim();
      const winnerId = String(winner.id || '').trim();
      if (loserId && winnerId && loserId !== winnerId) {
        remappedIds[loserId] = winnerId;
        removedIds.push(loserId);
      }
      // Preservar metadatos útiles que falten en el ganador sin pisar sus campos clave
      if (!winner.caja_host_usb_id && loser.caja_host_usb_id) {
        winner.caja_host_usb_id = loser.caja_host_usb_id;
      }
      if (!winner.host_ip_lan && loser.host_ip_lan) {
        winner.host_ip_lan = loser.host_ip_lan;
      }
      if (!winner.port_name && loser.port_name) {
        winner.port_name = loser.port_name;
      }
      if (loser.es_contingencia_cocina && !winner.es_contingencia_cocina) {
        winner.es_contingencia_cocina = true;
      }
      if (loser.tiene_monedero_rj11 && !winner.tiene_monedero_rj11) {
        winner.tiene_monedero_rj11 = true;
      }
    }

    winners.push(winner);
  }

  // Re-apuntar referencias en pos_cajas hacia los IDs ganadores
  const remappedCajas = (cajas || []).map((caja) => {
    const nextRec =
      caja.impresora_recibos_id && remappedIds[caja.impresora_recibos_id]
        ? remappedIds[caja.impresora_recibos_id]
        : caja.impresora_recibos_id;
    const nextCom =
      caja.impresora_comandas_id && remappedIds[caja.impresora_comandas_id]
        ? remappedIds[caja.impresora_comandas_id]
        : caja.impresora_comandas_id;
    const nextMon =
      caja.monedero_dispositivo_id && remappedIds[caja.monedero_dispositivo_id]
        ? remappedIds[caja.monedero_dispositivo_id]
        : caja.monedero_dispositivo_id;

    if (
      nextRec === caja.impresora_recibos_id &&
      nextCom === caja.impresora_comandas_id &&
      nextMon === caja.monedero_dispositivo_id
    ) {
      return caja;
    }

    return {
      ...caja,
      impresora_recibos_id: nextRec,
      impresora_comandas_id: nextCom,
      monedero_dispositivo_id: nextMon,
    };
  });

  return {
    dispositivos: winners,
    cajas: remappedCajas,
    removedIds,
    remappedIds,
  };
}

/**
 * Etiqueta legible para mostrar una impresora en selectores y badges:
 * - `<Nombre> · En esta PC (USB)`
 * - `<Nombre> · Vía Caja Principal (USB)` (o nombre de la caja host)
 * - `<Nombre> · Red <ip:puerto>`
 */
export function formatPrinterDisplayLabel(
  dev: PrinterDeviceLike,
  cajas: CajaPrinterRefLike[] = [],
  currentCajaId?: string | null
): string {
  const nombre = String(dev.nombre || '').trim() || String(dev.direccion || 'Impresora').trim();
  const key = buildCanonicalPrinterKey(dev);

  if (key.startsWith('tcp:')) {
    const endpoint = key.slice(4);
    return `${nombre} · Red ${endpoint}`;
  }

  const hostId = String(dev.caja_host_usb_id || '').trim();
  if (hostId && currentCajaId && hostId === currentCajaId) {
    return `${nombre} · En esta PC (USB)`;
  }

  if (hostId) {
    const hostCaja = cajas.find((c) => c.id === hostId);
    const hostLabel = hostCaja?.es_principal
      ? 'Caja Principal'
      : String(hostCaja?.nombre || '').trim() || 'Caja Principal';
    return `${nombre} · Vía ${hostLabel} (USB)`;
  }

  // Legado sin host_usb_id: si hay caja actual y es principal, o sin caja conocida
  const principal = cajas.find((c) => c.es_principal);
  if (principal?.id && currentCajaId && principal.id === currentCajaId) {
    return `${nombre} · En esta PC (USB)`;
  }
  return `${nombre} · Vía Caja Principal (USB)`;
}

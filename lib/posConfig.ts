import {
  DEFAULT_OPCIONES_PRINCIPIO_MENU,
  DEFAULT_OPCIONES_SOPA_MENU,
  normalizeOpcionesPrincipioDetalle,
  normalizeOpcionesSopaMenu,
  type OpcionRapidaMenu,
  type OpcionSopaMenu,
} from './empresaConfig';

export type GiroNegocio = 'RESTAURANTE' | 'COMERCIO_RETAIL' | 'HIBRIDO';
export type ModeloBascula =
  | 'SERIAL_TIPO_A'
  | 'SERIAL_TIPO_B'
  | 'SERIAL_TIPO_C'
  | 'SERIAL_TIPO_D'
  | 'GENERICA'
  | 'TORREY_MFQ'
  | 'RHINO_BAR'
  | 'CAS_PDII'
  | 'KRETZ';
export type ModeloCajon =
  | 'UNIVERSAL_RJ11'
  | 'PIN_2_STD'
  | 'PIN_5_ALT'
  | 'PULSO_RAPIDO'
  | 'PULSO_CAMPANA'
  | 'EPSON_STD'
  | 'STAR_TSP'
  | 'CITIZEN'
  | 'POSLINE'
  | '3NSTAR_CD350';
export type RolTerminal = 'PRINCIPAL' | 'SECUNDARIA' | 'COMANDERO';
export type PoliticaAnulacionComandados = 'ESTRICTO_PIN' | 'CAJA_CON_AUDITORIA';
export type MotivoCodigoAnulacion =
  | 'ERROR_DIGITACION'
  | 'CLIENTE_DESISTIO'
  | 'DEVUELTO_COCINA'
  | 'COMANDA_DUPLICADA'
  | 'OTRO';

export interface MotivoAnulacionOption {
  code: MotivoCodigoAnulacion;
  label: string;
  requiresNote?: boolean;
}

export const MOTIVOS_ANULACION_COMANDADOS: readonly MotivoAnulacionOption[] = [
  { code: 'ERROR_DIGITACION', label: 'Error de digitación' },
  { code: 'CLIENTE_DESISTIO', label: 'Cliente desistió' },
  { code: 'DEVUELTO_COCINA', label: 'Devuelto por cocina' },
  { code: 'COMANDA_DUPLICADA', label: 'Comanda duplicada' },
  { code: 'OTRO', label: 'Otro', requiresNote: true },
] as const;

export function isValidMotivoCodigoAnulacion(value: unknown): value is MotivoCodigoAnulacion {
  const clean = String(value || '').trim().toUpperCase();
  return MOTIVOS_ANULACION_COMANDADOS.some((m) => m.code === clean);
}

export function getMotivoLabelAnulacion(code: unknown): string {
  const clean = String(code || '').trim().toUpperCase();
  const found = MOTIVOS_ANULACION_COMANDADOS.find((m) => m.code === clean);
  return found ? found.label : clean || 'Sin motivo';
}

export function normalizePoliticaAnulacion(value: unknown): PoliticaAnulacionComandados {
  return String(value || '').trim().toUpperCase() === 'ESTRICTO_PIN'
    ? 'ESTRICTO_PIN'
    : 'CAJA_CON_AUDITORIA';
}

export function canCancelCommandedWithAudit(params: {
  politicaAnulacionComandados?: PoliticaAnulacionComandados | string | null;
  rolTerminal?: RolTerminal | string | null;
  permitirAnulacionAuditoriaEnSecundaria?: boolean;
}): boolean {
  const rol = String(params.rolTerminal || 'PRINCIPAL').trim().toUpperCase();
  if (rol === 'COMANDERO') return false;
  const politica = normalizePoliticaAnulacion(params.politicaAnulacionComandados);
  if (politica !== 'CAJA_CON_AUDITORIA') return false;
  // Paridad total WP-PAR-02: CAJA_PRINCIPAL y CAJA_AUXILIAR (SECUNDARIA) comparten la misma capacidad.
  return rol === 'PRINCIPAL' || rol === 'SECUNDARIA' || rol === 'AUXILIAR';
}

export interface ElianaPosConfig {
  // 1. Identidad del Comercio (configurable para cualquier negocio, cero texto quemado)
  nombreComercial: string;
  subtituloComercial: string;
  nit: string;
  direccion: string;
  telefono: string;
  mensajePieTicket: string;

  // 2. Giro de Negocio y Módulos Activos
  giro: GiroNegocio;
  habilitaMesas: boolean;
  habilitaDomicilios: boolean;
  habilitaComandasCocina: boolean;
  habilitaPropinas: boolean;
  habilitaPropinasExplicito?: boolean;
  porcentajePropinaSugerida: number;
  habilitaPesajeAutomatico: boolean;
  nombreImpuesto: string;
  porcentajeImpuesto: number;
  facturacionElectronicaDianActiva?: boolean;
  zonasMesas: string[];

  // 3. Red Local Multi-Caja (LAN) y Servidor Cloud
  rolTerminal: RolTerminal;
  nombreCaja: string;
  ipCajaPrincipal: string;
  forzarNodoPrincipalLocal?: boolean;
  urlServidorNube: string;
  lanSharedKey?: string;
  requierePinMeseroComandero?: boolean;
  autoBloqueoMeseroSegundos?: number;
  imprimirComandasPorPrincipal?: boolean;
  impresorasEstaciones?: Record<string, string>;

  // 4. Periféricos del Equipo
  modeloBascula: ModeloBascula;
  puertoBascula: string;
  modeloCajon: ModeloCajon;
  ipImpresora: string;
  anchoTicketMm: 80 | 58;

  // 5. Preferencias del Launcher y Actualizaciones (Desktop)
  autoCheckUpdates?: boolean;
  notifyOnUpdate?: boolean;
  startupScreen?: 'HUB' | 'POS_VENTAS';
  themeDesktop?: 'LIGHT' | 'DARK';
  carpetaImpresionesPdf?: string;

  // 6. Escala Adaptativa (Zoom UI) y Visibilidad de Atajos (.eliana-kbd)
  escalaInterfazModo?: 'AUTO' | 'MANUAL';
  escalaInterfazPct?: number;
  mostrarAtajosTeclado?: boolean;

  // 7. Opciones Dinámicas de Menú Compuesto (sincronizado desde empresa_config)
  opcionesPrincipioMenu?: string[];
  opcionesPrincipioDetalleMenu?: OpcionRapidaMenu[];
  opcionesSopaMenu?: OpcionSopaMenu[];

  // 8. Política Antifraude de Anulación de Comandados (WP-F3-06)
  politicaAnulacionComandados?: PoliticaAnulacionComandados;
  permitirAnulacionAuditoriaEnSecundaria?: boolean;
}

export const POS_CONFIG_STORAGE_KEY = 'eliana_pos_terminal_config_v1';

export const DEFAULT_ELIANA_POS_CONFIG: ElianaPosConfig = {
  nombreComercial: 'MI EMPRESA',
  subtituloComercial: '',
  nit: '',
  direccion: '',
  telefono: '',
  mensajePieTicket: '¡Gracias por su compra!',

  giro: 'RESTAURANTE',
  habilitaMesas: true,
  habilitaDomicilios: true,
  habilitaComandasCocina: true,
  habilitaPropinas: true,
  porcentajePropinaSugerida: 0,
  habilitaPesajeAutomatico: false,
  nombreImpuesto: 'Impoconsumo',
  porcentajeImpuesto: 8,
  facturacionElectronicaDianActiva: false,
  zonasMesas: [],

  rolTerminal: 'PRINCIPAL',
  nombreCaja: 'Caja 1',
  ipCajaPrincipal: '127.0.0.1:4545',
  urlServidorNube: '',
  lanSharedKey: '',
  requierePinMeseroComandero: true,
  autoBloqueoMeseroSegundos: 45,
  imprimirComandasPorPrincipal: true,
  impresorasEstaciones: {},

  modeloBascula: 'SERIAL_TIPO_A',
  puertoBascula: 'COM3',
  modeloCajon: 'UNIVERSAL_RJ11',
  ipImpresora: 'usb:default',
  anchoTicketMm: 58,

  autoCheckUpdates: true,
  notifyOnUpdate: true,
  startupScreen: 'HUB',
  themeDesktop: 'LIGHT',
  carpetaImpresionesPdf: '',

  escalaInterfazModo: 'AUTO',
  escalaInterfazPct: 100,
  mostrarAtajosTeclado: true,
  opcionesPrincipioMenu: DEFAULT_OPCIONES_PRINCIPIO_MENU,
  opcionesPrincipioDetalleMenu: DEFAULT_OPCIONES_PRINCIPIO_MENU.map((nombre) => ({
    nombre,
    recargo: 0,
    producto_id: null,
  })),
  opcionesSopaMenu: DEFAULT_OPCIONES_SOPA_MENU,
  politicaAnulacionComandados: 'CAJA_CON_AUDITORIA',
  permitirAnulacionAuditoriaEnSecundaria: false,
};

export function getPresetForGiro(giro: GiroNegocio): Partial<ElianaPosConfig> {
  if (giro === 'COMERCIO_RETAIL') {
    return {
      giro: 'COMERCIO_RETAIL',
      habilitaMesas: false,
      habilitaDomicilios: false,
      habilitaComandasCocina: false,
      habilitaPropinas: false,
      porcentajePropinaSugerida: 0,
      habilitaPesajeAutomatico: true,
      nombreImpuesto: 'IVA',
      porcentajeImpuesto: 19,
    };
  }
  if (giro === 'HIBRIDO') {
    return {
      giro: 'HIBRIDO',
      habilitaMesas: true,
      habilitaDomicilios: true,
      habilitaComandasCocina: false,
      habilitaPropinas: false,
      porcentajePropinaSugerida: 0,
      habilitaPesajeAutomatico: true,
      nombreImpuesto: 'IVA',
      porcentajeImpuesto: 19,
    };
  }
  return {
    giro: 'RESTAURANTE',
    habilitaMesas: true,
    habilitaDomicilios: true,
    habilitaComandasCocina: true,
    habilitaPropinas: true,
    porcentajePropinaSugerida: 0,
    habilitaPesajeAutomatico: false,
    nombreImpuesto: 'Impoconsumo',
    porcentajeImpuesto: 8,
  };
}

export function loadElianaPosConfig(): ElianaPosConfig {
  if (typeof window === 'undefined') return DEFAULT_ELIANA_POS_CONFIG;
  try {
    const raw = localStorage.getItem(POS_CONFIG_STORAGE_KEY);
    if (!raw) return DEFAULT_ELIANA_POS_CONFIG;
    const parsed = JSON.parse(raw) as Partial<ElianaPosConfig> | null;
    if (!parsed || typeof parsed !== 'object') return DEFAULT_ELIANA_POS_CONFIG;
    let anchoTicketMm: 80 | 58 = parsed.anchoTicketMm === 80 ? 80 : 58;
    let needsPersist = false;
    let migrated58 = false;
    if (!localStorage.getItem('eliana_migrated_58mm_v1')) {
      anchoTicketMm = 58;
      localStorage.setItem('eliana_migrated_58mm_v1', '1');
      needsPersist = true;
      migrated58 = true;
    }

    let habilitaPropinas = parsed.habilitaPropinas;
    let porcentajePropinaSugerida = parsed.porcentajePropinaSugerida;
    const isOldDefaultRestaurante =
      (parsed.giro === undefined || parsed.giro === 'RESTAURANTE') &&
      parsed.habilitaPropinasExplicito !== true &&
      (parsed.habilitaPropinas === undefined ||
        (parsed.habilitaPropinas === false && Number(parsed.porcentajePropinaSugerida || 0) === 0));

    if (!localStorage.getItem('eliana_migrated_propinas_v1')) {
      if (isOldDefaultRestaurante) {
        habilitaPropinas = true;
        porcentajePropinaSugerida = 0;
        needsPersist = true;
      }
      localStorage.setItem('eliana_migrated_propinas_v1', '1');
    } else if (parsed.habilitaPropinas === undefined) {
      habilitaPropinas = DEFAULT_ELIANA_POS_CONFIG.habilitaPropinas;
      porcentajePropinaSugerida = DEFAULT_ELIANA_POS_CONFIG.porcentajePropinaSugerida;
      needsPersist = true;
    }

    // WP-F4-02: limpiar 10% heredado por defecto sin bloquear una configuración explícita posterior.
    if (!localStorage.getItem('eliana_migrated_zero_default_tip_v1')) {
      if (
        Number(porcentajePropinaSugerida) === 10 &&
        parsed.habilitaPropinasExplicito !== true
      ) {
        porcentajePropinaSugerida = 0;
        needsPersist = true;
      }
      localStorage.setItem('eliana_migrated_zero_default_tip_v1', '1');
    }

    const cleanIpImp =
      !parsed.ipImpresora || parsed.ipImpresora === '127.0.0.1:9100'
        ? 'usb:default'
        : parsed.ipImpresora;
    const resolved: ElianaPosConfig = {
      ...DEFAULT_ELIANA_POS_CONFIG,
      ...parsed,
      habilitaPropinas:
        habilitaPropinas !== undefined
          ? Boolean(habilitaPropinas)
          : DEFAULT_ELIANA_POS_CONFIG.habilitaPropinas,
      porcentajePropinaSugerida:
        porcentajePropinaSugerida !== undefined && Number.isFinite(Number(porcentajePropinaSugerida))
          ? Number(porcentajePropinaSugerida)
          : DEFAULT_ELIANA_POS_CONFIG.porcentajePropinaSugerida,
      ipImpresora: cleanIpImp,
      anchoTicketMm,
      zonasMesas:
        Array.isArray(parsed.zonasMesas) && parsed.zonasMesas.length > 0
          ? parsed.zonasMesas
          : DEFAULT_ELIANA_POS_CONFIG.zonasMesas,
      politicaAnulacionComandados: normalizePoliticaAnulacion(parsed.politicaAnulacionComandados),
      permitirAnulacionAuditoriaEnSecundaria:
        parsed.permitirAnulacionAuditoriaEnSecundaria === true,
    };
    if (needsPersist) {
      localStorage.setItem(
        POS_CONFIG_STORAGE_KEY,
        JSON.stringify(migrated58 ? { ...resolved, modeloCajon: 'UNIVERSAL_RJ11' } : resolved)
      );
    }
    return resolved;
  } catch {
    return DEFAULT_ELIANA_POS_CONFIG;
  }
}

export function saveElianaPosConfig(config: ElianaPosConfig): void {
  if (typeof window === 'undefined') return;
  try {
    localStorage.setItem(POS_CONFIG_STORAGE_KEY, JSON.stringify(config));
  } catch {
    // ignore storage quota errors
  }
}

export function syncEmpresaToPosConfig(emp: {
  nombre_comercial?: string;
  lema_fiscal?: string;
  subtitulo?: string;
  nit?: string;
  direccion?: string;
  telefono?: string;
  mensaje_pie_ticket?: string;
  impuesto_nombre?: string;
  impuesto_pct?: number;
  giro_negocio?: string;
  opciones_principio_menu?: string[];
  opciones_principio_detalles?: OpcionRapidaMenu[];
  opciones_sopa_menu?: OpcionSopaMenu[];
  politica_anulacion_comandados?: PoliticaAnulacionComandados | string;
  permitir_anulacion_auditoria_secundaria?: boolean;
}): ElianaPosConfig {
  const current = loadElianaPosConfig();
  const hasExplicitPrincipios = Array.isArray(emp.opciones_principio_menu);
  const hasExplicitDetalles = Array.isArray(emp.opciones_principio_detalles);
  const nextPrincipios = hasExplicitPrincipios
    ? (emp.opciones_principio_menu || []).map((s) => String(s || '').trim()).filter(Boolean)
    : hasExplicitDetalles
      ? normalizeOpcionesPrincipioDetalle(emp.opciones_principio_detalles).map((d) => d.nombre)
      : current.opcionesPrincipioMenu ?? DEFAULT_OPCIONES_PRINCIPIO_MENU;

  const nextDetalles = hasExplicitDetalles
    ? normalizeOpcionesPrincipioDetalle(emp.opciones_principio_detalles)
    : hasExplicitPrincipios
      ? normalizeOpcionesPrincipioDetalle(null, nextPrincipios)
      : current.opcionesPrincipioDetalleMenu ??
        normalizeOpcionesPrincipioDetalle(null, nextPrincipios);

  const next: ElianaPosConfig = {
    ...current,
    nombreComercial: String(emp.nombre_comercial || '').trim() || current.nombreComercial,
    subtituloComercial:
      String(emp.lema_fiscal || emp.subtitulo || '').trim() || current.subtituloComercial,
    nit: String(emp.nit || '').trim() || current.nit,
    direccion: String(emp.direccion || '').trim() || current.direccion,
    telefono: String(emp.telefono || '').trim() || current.telefono,
    mensajePieTicket:
      String(emp.mensaje_pie_ticket || '').trim() || current.mensajePieTicket,
    nombreImpuesto: String(emp.impuesto_nombre || '').trim() || current.nombreImpuesto,
    porcentajeImpuesto: Number.isFinite(Number(emp.impuesto_pct))
      ? Number(emp.impuesto_pct)
      : current.porcentajeImpuesto,
    opcionesPrincipioMenu: nextPrincipios,
    opcionesPrincipioDetalleMenu: nextDetalles,
    opcionesSopaMenu: Array.isArray(emp.opciones_sopa_menu)
      ? normalizeOpcionesSopaMenu(emp.opciones_sopa_menu)
      : current.opcionesSopaMenu ?? DEFAULT_OPCIONES_SOPA_MENU,
    politicaAnulacionComandados:
      emp.politica_anulacion_comandados !== undefined
        ? normalizePoliticaAnulacion(emp.politica_anulacion_comandados)
        : normalizePoliticaAnulacion(current.politicaAnulacionComandados),
    permitirAnulacionAuditoriaEnSecundaria:
      typeof emp.permitir_anulacion_auditoria_secundaria === 'boolean'
        ? emp.permitir_anulacion_auditoria_secundaria
        : current.permitirAnulacionAuditoriaEnSecundaria === true,
  };
  saveElianaPosConfig(next);
  return next;
}

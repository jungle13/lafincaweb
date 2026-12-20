export interface EmpresaConfig {
  id: number;
  nombre_comercial: string;
  razon_social?: string;
  pos_nombre: string;
  subtitulo: string;
  propietario: string;
  nit: string;
  digito_verificacion?: string;
  tipo_persona?: string;
  regimen_tributario?: string;
  es_agente_retenedor?: boolean;
  iva_compras_mayor_valor_costo?: boolean;
  uvt_vigente?: number;
  tarifa_reteica_por_mil?: number;
  capital_inicial_patrimonio?: number;
  direccion: string;
  telefono: string;
  logo_url: string;
  logo_empresa_claro_url?: string;
  logo_empresa_oscuro_url?: string;
  impuesto_nombre: string;
  impuesto_pct: number;
  moneda: string;
  giro_negocio?: string;
  lema_fiscal?: string;
  mensaje_pie_ticket?: string;
  saludo_whatsapp_crm?: string;
  habilitar_menu_compuesto?: boolean;
  opciones_principio_menu?: string[];
  opciones_principio_detalles?: OpcionRapidaMenu[];
  opciones_sopa_menu?: OpcionSopaMenu[];
  politica_anulacion_comandados?: 'ESTRICTO_PIN' | 'CAJA_CON_AUDITORIA';
  permitir_anulacion_auditoria_secundaria?: boolean;
}

export interface OpcionSopaMenu {
  nombre: string;
  recargo: number;
  producto_id?: string | null;
}

export type OpcionRapidaMenu = OpcionSopaMenu;

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const DEFAULT_OPCIONES_SOPA_MENU: OpcionSopaMenu[] = [
  { nombre: 'Sopa de pastas', recargo: 0, producto_id: null },
  { nombre: 'Sopa de verduras', recargo: 0, producto_id: null },
  { nombre: 'Sopa de arroz', recargo: 0, producto_id: null },
  { nombre: 'Sopa de colicero', recargo: 0, producto_id: null },
  { nombre: 'Crema de auyama', recargo: 0, producto_id: null },
  { nombre: 'Sancocho domingo', recargo: 1000, producto_id: null },
];

export function normalizeOpcionesSopaMenu(raw: unknown): OpcionSopaMenu[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const result: OpcionSopaMenu[] = [];
  for (const item of raw) {
    let nombre = '';
    let recargo = 0;
    let productoId: string | null = null;
    if (typeof item === 'string') {
      nombre = item.trim();
    } else if (item && typeof item === 'object') {
      const obj = item as Record<string, unknown>;
      nombre = String(obj.nombre ?? '').trim();
      const parsedRecargo = Number(obj.recargo ?? 0);
      recargo = Number.isFinite(parsedRecargo) ? Math.max(0, Math.round(parsedRecargo)) : 0;
      const rawPid = typeof obj.producto_id === 'string' ? obj.producto_id.trim() : '';
      productoId = rawPid && UUID_REGEX.test(rawPid) ? rawPid : null;
    }
    if (!nombre) continue;
    const key = nombre.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    result.push({ nombre, recargo, producto_id: productoId });
  }
  return result;
}

export function normalizeOpcionesPrincipioDetalle(
  rawDetalles: unknown,
  fallbackNames?: unknown
): OpcionRapidaMenu[] {
  if (Array.isArray(rawDetalles)) {
    return normalizeOpcionesSopaMenu(rawDetalles);
  }
  if (Array.isArray(fallbackNames)) {
    return normalizeOpcionesSopaMenu(
      fallbackNames.map((n) => ({ nombre: String(n ?? '').trim(), recargo: 0, producto_id: null }))
    );
  }
  return DEFAULT_OPCIONES_PRINCIPIO_MENU.map((nombre) => ({
    nombre,
    recargo: 0,
    producto_id: null,
  }));
}

export const DEFAULT_OPCIONES_PRINCIPIO_MENU: string[] = [
  'Frijoles',
  'Ullucos',
  'Lentejas',
  'Garbanzos',
  'Arvejas',
  'Blanquillos',
  'Espaguetis',
  'Macarrones',
  'Habichuelas guisadas',
  'Zanahoria cocida',
  'Espinacas salteadas',
  'Verduras salteadas',
  'Papas guisadas',
];

export const EMPRESA_CACHE_STORAGE_KEY = 'eliana_empresa_config_cache_v1';

export const DEFAULT_EMPRESA_CONFIG: EmpresaConfig = {
  id: 1,
  nombre_comercial: process.env.NEXT_PUBLIC_EMPRESA_NOMBRE || 'ELIANA',
  razon_social: process.env.NEXT_PUBLIC_EMPRESA_RAZON_SOCIAL || '',
  pos_nombre: process.env.NEXT_PUBLIC_POS_NOMBRE || 'ELIANA POS',
  subtitulo: process.env.NEXT_PUBLIC_EMPRESA_SUBTITULO || 'Sistema de Gestión y Costeo',
  propietario: process.env.NEXT_PUBLIC_EMPRESA_PROPIETARIO || '',
  nit: process.env.NEXT_PUBLIC_EMPRESA_NIT || '',
  direccion: process.env.NEXT_PUBLIC_EMPRESA_DIRECCION || '',
  telefono: process.env.NEXT_PUBLIC_EMPRESA_TELEFONO || '',
  logo_url: '',
  logo_empresa_claro_url: '',
  logo_empresa_oscuro_url: '',
  impuesto_nombre: 'Impoconsumo',
  impuesto_pct: 8,
  moneda: 'COP',
  giro_negocio: 'RESTAURANTE',
  lema_fiscal: '',
  mensaje_pie_ticket: 'Gracias por su compra',
  saludo_whatsapp_crm:
    'Hola {cliente}, te saludamos de {empresa}. Compartimos nuestro catálogo y menú para pedidos.',
  habilitar_menu_compuesto: true,
  opciones_principio_menu: DEFAULT_OPCIONES_PRINCIPIO_MENU,
  opciones_principio_detalles: DEFAULT_OPCIONES_PRINCIPIO_MENU.map((nombre) => ({
    nombre,
    recargo: 0,
    producto_id: null,
  })),
  opciones_sopa_menu: DEFAULT_OPCIONES_SOPA_MENU,
  politica_anulacion_comandados: 'CAJA_CON_AUDITORIA',
  permitir_anulacion_auditoria_secundaria: false,
};

export function normalizeEmpresaConfig(raw?: Partial<EmpresaConfig> | null): EmpresaConfig {
  const hasExplicitPrincipios = Array.isArray(raw?.opciones_principio_menu);
  const hasExplicitDetalles = Array.isArray(raw?.opciones_principio_detalles);
  const rawPrincipios = hasExplicitPrincipios
    ? (raw!.opciones_principio_menu || []).map((item) => String(item || '').trim()).filter(Boolean)
    : [];
  const hasExplicitSopas = Array.isArray(raw?.opciones_sopa_menu);

  const detalles = hasExplicitDetalles
    ? normalizeOpcionesPrincipioDetalle(raw?.opciones_principio_detalles)
    : hasExplicitPrincipios
      ? normalizeOpcionesPrincipioDetalle(null, rawPrincipios)
      : normalizeOpcionesPrincipioDetalle(null, DEFAULT_OPCIONES_PRINCIPIO_MENU);

  const merged: EmpresaConfig = {
    ...DEFAULT_EMPRESA_CONFIG,
    ...(raw || {}),
    impuesto_pct: Number(raw?.impuesto_pct ?? DEFAULT_EMPRESA_CONFIG.impuesto_pct),
    habilitar_menu_compuesto: raw?.habilitar_menu_compuesto !== false,
    opciones_principio_detalles: detalles,
    opciones_principio_menu:
      hasExplicitPrincipios && !hasExplicitDetalles
        ? rawPrincipios
        : detalles.map((d) => d.nombre),
    opciones_sopa_menu: hasExplicitSopas
      ? normalizeOpcionesSopaMenu(raw?.opciones_sopa_menu)
      : DEFAULT_OPCIONES_SOPA_MENU,
    politica_anulacion_comandados:
      String(raw?.politica_anulacion_comandados || '').trim().toUpperCase() === 'ESTRICTO_PIN'
        ? 'ESTRICTO_PIN'
        : 'CAJA_CON_AUDITORIA',
    permitir_anulacion_auditoria_secundaria: raw?.permitir_anulacion_auditoria_secundaria === true,
  };
  return merged;
}

export function loadCachedEmpresaConfig(): EmpresaConfig {
  if (typeof window === 'undefined') return DEFAULT_EMPRESA_CONFIG;
  try {
    const raw = localStorage.getItem(EMPRESA_CACHE_STORAGE_KEY);
    if (!raw) return DEFAULT_EMPRESA_CONFIG;
    return normalizeEmpresaConfig(JSON.parse(raw) as Partial<EmpresaConfig>);
  } catch {
    return DEFAULT_EMPRESA_CONFIG;
  }
}

export function saveCachedEmpresaConfig(cfg: Partial<EmpresaConfig> | null | undefined): EmpresaConfig {
  const normalized = normalizeEmpresaConfig(cfg);
  if (typeof window !== 'undefined') {
    try {
      localStorage.setItem(EMPRESA_CACHE_STORAGE_KEY, JSON.stringify(normalized));
    } catch {
      // Ignorar errores de cuota
    }
  }
  return normalized;
}

export function getCachedCompanyDisplayName(): string {
  const cfg = loadCachedEmpresaConfig();
  return (
    String(cfg.razon_social || '').trim() ||
    String(cfg.nombre_comercial || '').trim() ||
    'ELIANA SUITE'
  );
}

export function formatCrmWhatsappGreeting(
  empresa: Pick<EmpresaConfig, 'nombre_comercial' | 'saludo_whatsapp_crm'>,
  clientName?: string | null
): string {
  const cliente = String(clientName || '').trim() || 'estimado cliente';
  const nombreEmpresa = String(empresa.nombre_comercial || '').trim() || 'nuestro equipo';
  const template =
    String(empresa.saludo_whatsapp_crm || '').trim() ||
    'Hola {cliente}, te saludamos de {empresa}. Compartimos nuestro catálogo para pedidos y eventos.';
  return template
    .replace(/\{cliente\}/gi, cliente)
    .replace(/\{empresa\}/gi, nombreEmpresa);
}

export function isTauriDesktop(): boolean {
  if (typeof window === 'undefined') return false;
  return Boolean(
    (window as unknown as { __TAURI__?: unknown; __TAURI_INTERNALS__?: unknown }).__TAURI__ ||
    (window as unknown as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__
  );
}

export function getTerminalCajaNombre(): string {
  if (typeof window === 'undefined') return 'Caja Principal';
  try {
    return localStorage.getItem('eliana_pos_terminal_caja') || 'Caja Principal';
  } catch {
    return 'Caja Principal';
  }
}

export function formatDurationHMS(startedAtIso: string | null | undefined, nowMs = Date.now()): string {
  if (!startedAtIso) return '00:00:00';
  const startMs = new Date(startedAtIso).getTime();
  if (!Number.isFinite(startMs)) return '00:00:00';
  const diffSec = Math.max(0, Math.floor((nowMs - startMs) / 1000));
  const hrs = Math.floor(diffSec / 3600);
  const mins = Math.floor((diffSec % 3600) / 60);
  const secs = diffSec % 60;
  return `${String(hrs).padStart(2, '0')}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export function formatMinutesHuman(totalMinutes: number | null | undefined): string {
  if (totalMinutes == null || !Number.isFinite(totalMinutes) || totalMinutes < 0) return '—';
  const hrs = Math.floor(totalMinutes / 60);
  const mins = Math.round(totalMinutes % 60);
  if (hrs <= 0) return `${mins} min`;
  return `${hrs}h ${String(mins).padStart(2, '0')}m`;
}

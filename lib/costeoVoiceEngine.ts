import {
  getPosEquivalenceOptions,
  resolveOfficialBaseUnit,
  type PosCatalogItem,
  type PosEquivalenceOption,
} from '@/lib/posInsumosHelper';

export type CosteoVoiceTabKey =
  | 'COCINA_APERTURA'
  | 'TRASLADOS'
  | 'DEVOLUCIONES'
  | 'COCINA_CIERRE'
  | 'CONSUMOS'
  | 'MERMAS'
  | 'BODEGA';

export type CosteoVoiceSqlTipo =
  | 'APERTURA'
  | 'TRASLADO'
  | 'DEVOLUCION'
  | 'CIERRE'
  | 'CONSUMO'
  | 'MERMA'
  | 'BODEGA_APERTURA'
  | 'BODEGA_CIERRE';

export type CosteoVoiceIntentType =
  | 'ADD_ITEMS'
  | 'SWITCH_TAB'
  | 'WHERE_AM_I'
  | 'READ_LAST'
  | 'UNDO_LAST'
  | 'CORRECT_ITEM'
  | 'PAUSE'
  | 'IGNORE_CHATTER';

export interface VoiceCatalogCandidate extends PosCatalogItem {
  costo_unitario_base?: number;
  nombre_normalizado?: string;
  activo?: boolean;
}

export interface VoiceRecentEntry {
  id: string;
  nombre: string;
  cantidad: number;
  unidad: string;
  total: number;
  hora?: string;
  tab?: CosteoVoiceTabKey;
  tipo?: string;
  insumoId?: string;
  observaciones?: string;
}

export interface RawVoiceItemExtraction {
  rawName: string;
  quantity: number;
  rawUnit?: string;
  motivo?: string;
  responsable?: string;
}

export interface RawVoiceCommandPayload {
  intent: CosteoVoiceIntentType;
  targetTab?: CosteoVoiceTabKey | string | null;
  items?: RawVoiceItemExtraction[];
  count?: number;
  correctionTarget?: string;
  correctionQuantity?: number;
  correctionUnit?: string;
  wakeWordDetected?: boolean;
  rawTranscript?: string;
}

export interface ResolvedVoiceItem {
  insumoId: string;
  nombre: string;
  categoria: string;
  esPlatoVenta?: boolean;
  qtyInput: number;
  rawUnit: string;
  eqId: string;
  eqShortLabel: string;
  factorToBase: number;
  baseQty: number;
  baseUnit: string;
  unitPrice: number;
  total: number;
  observaciones: string;
  horaExacta: string;
  score: number;
}

export interface UnresolvedVoiceItem {
  rawName: string;
  quantity: number;
  rawUnit?: string;
  reason: string;
}

export interface ResolvedVoiceCorrection {
  targetRegistroId: string;
  nombre: string;
  previousQty: number;
  previousTotal: number;
  newBaseQty: number;
  newBaseUnit: string;
  newUnitPrice: number;
  newTotal: number;
  observaciones: string;
  horaExacta: string;
}

export interface ResolvedVoiceCommandResult {
  intent: CosteoVoiceIntentType;
  shouldSave: boolean;
  targetTab?: CosteoVoiceTabKey;
  items: ResolvedVoiceItem[];
  unresolvedItems: UnresolvedVoiceItem[];
  undoRegistroIds: string[];
  readEntries: VoiceRecentEntry[];
  correction?: ResolvedVoiceCorrection;
  whereAmISummary?: {
    tab: CosteoVoiceTabKey;
    tabLabel: string;
    fecha: string;
    count: number;
    total: number;
  };
  ttsMessage: string | null;
  horaExacta: string;
  usedFastPath: boolean;
}

export interface VoiceResolutionContext {
  activeTab: CosteoVoiceTabKey;
  fecha: string;
  catalog: VoiceCatalogCandidate[];
  preciosVigentes?: Record<string, { unitPrice?: number } | number>;
  recentEntries?: VoiceRecentEntry[];
  tabCount?: number;
  tabTotal?: number;
  now?: Date | string | number;
  usedFastPath?: boolean;
}

export interface CosteoVoiceTabMeta {
  key: CosteoVoiceTabKey;
  label: string;
  sqlTipo: CosteoVoiceSqlTipo;
  uiTipo: string;
  aliases: string[];
}

export const COSTEO_VOICE_TAB_META: Record<CosteoVoiceTabKey, CosteoVoiceTabMeta> = {
  COCINA_APERTURA: {
    key: 'COCINA_APERTURA',
    label: 'Apertura',
    sqlTipo: 'APERTURA',
    uiTipo: 'INVENTARIO_INICIAL_COCINA',
    aliases: [
      'apertura',
      'cocina apertura',
      'apertura cocina',
      'apertura de cocina',
      'inventario inicial',
      'amanece',
    ],
  },
  TRASLADOS: {
    key: 'TRASLADOS',
    label: 'Traslados',
    sqlTipo: 'TRASLADO',
    uiTipo: 'BODEGA_A_COCINA',
    aliases: [
      'traslado',
      'traslados',
      'bajada a cocina',
      'bodega a cocina',
      'movimiento',
      'movimientos',
    ],
  },
  DEVOLUCIONES: {
    key: 'DEVOLUCIONES',
    label: 'Devoluciones',
    sqlTipo: 'DEVOLUCION',
    uiTipo: 'DEVOLUCION_COCINA',
    aliases: [
      'devolucion',
      'devoluciones',
      'devolucion a bodega',
      'sobrante a bodega',
      'regreso a bodega',
    ],
  },
  COCINA_CIERRE: {
    key: 'COCINA_CIERRE',
    label: 'Cierre',
    sqlTipo: 'CIERRE',
    uiTipo: 'COCINA_CIERRE',
    aliases: [
      'cierre',
      'cocina cierre',
      'cierre de cocina',
      'cierre cocina',
      'quedo en cocina',
    ],
  },
  CONSUMOS: {
    key: 'CONSUMOS',
    label: 'Consumos',
    sqlTipo: 'CONSUMO',
    uiTipo: 'CONSUMO',
    aliases: [
      'consumo',
      'consumos',
      'consumo personal',
      'consumo del personal',
      'comida empleados',
      'comida de empleados',
    ],
  },
  MERMAS: {
    key: 'MERMAS',
    label: 'Mermas',
    sqlTipo: 'MERMA',
    uiTipo: 'MERMA',
    aliases: [
      'merma',
      'mermas',
      'danado',
      'vencido',
      'baja',
      'bajas',
      'desperdicio',
    ],
  },
  BODEGA: {
    key: 'BODEGA',
    label: 'Bodega',
    sqlTipo: 'BODEGA_CIERRE',
    uiTipo: 'BODEGA_CIERRE',
    aliases: [
      'bodega',
      'bodega general',
      'inventario bodega',
      'inventario de bodega',
      'cierre bodega',
      'cierre de bodega',
    ],
  },
};

const VALID_TABS = new Set<CosteoVoiceTabKey>(
  Object.keys(COSTEO_VOICE_TAB_META) as CosteoVoiceTabKey[]
);

const VALID_INTENTS = new Set<CosteoVoiceIntentType>([
  'ADD_ITEMS',
  'SWITCH_TAB',
  'WHERE_AM_I',
  'READ_LAST',
  'UNDO_LAST',
  'CORRECT_ITEM',
  'PAUSE',
  'IGNORE_CHATTER',
]);

const BOGOTA_TIME_FORMATTER = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'America/Bogota',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hour12: false,
});

export function formatBogotaExactTime(input?: Date | string | number): string {
  const date = input instanceof Date ? input : input !== undefined ? new Date(input) : new Date();
  if (Number.isNaN(date.getTime())) {
    const rawFallback = BOGOTA_TIME_FORMATTER.format(new Date());
    return rawFallback.startsWith('24:') ? `00:${rawFallback.slice(3)}` : rawFallback;
  }
  const formatted = BOGOTA_TIME_FORMATTER.format(date);
  return formatted.startsWith('24:') ? `00:${formatted.slice(3)}` : formatted;
}

export function extractExactHoraFromObservaciones(
  observaciones?: string | null
): string | null {
  if (!observaciones) return null;
  const match = String(observaciones).match(/\[(?:VOZ\s+)?(\d{2}:\d{2}:\d{2})\]/i);
  return match ? match[1] : null;
}

export function resolveRegistroHoraLabel(
  observaciones?: string | null,
  createdAt?: string | Date | number | null
): string {
  const stamped = extractExactHoraFromObservaciones(observaciones);
  if (stamped) return stamped;
  if (createdAt !== null && createdAt !== undefined && createdAt !== '') {
    return formatBogotaExactTime(createdAt);
  }
  return formatBogotaExactTime();
}

export function normalizeVoiceText(raw: string): string {
  return String(raw || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9.,/\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

const SPANISH_NUMBERS: Record<string, number> = {
  un: 1,
  uno: 1,
  una: 1,
  dos: 2,
  tres: 3,
  cuatro: 4,
  cinco: 5,
  seis: 6,
  siete: 7,
  ocho: 8,
  nueve: 9,
  diez: 10,
  once: 11,
  doce: 12,
  trece: 13,
  catorce: 14,
  quince: 15,
  dieciseis: 16,
  diecisiete: 17,
  dieciocho: 18,
  diecinueve: 19,
  veinte: 20,
  veintiun: 21,
  veintiuna: 21,
  veintiuno: 21,
  veintidos: 22,
  veintitres: 23,
  veinticuatro: 24,
  veinticinco: 25,
  veintiseis: 26,
  veintisiete: 27,
  veintiocho: 28,
  veintinueve: 29,
  treinta: 30,
  cuarenta: 40,
  cincuenta: 50,
  sesenta: 60,
  setenta: 70,
  ochenta: 80,
  noventa: 90,
  cien: 100,
  ciento: 100,
  medio: 0.5,
  media: 0.5,
};

export function parseSpanishNumberToken(token?: string | number | null): number | null {
  if (typeof token === 'number' && Number.isFinite(token)) return token;
  const n = normalizeVoiceText(String(token || '')).replace(/,/g, '.');
  if (!n) return null;
  if (/^\d+(?:\.\d+)?$/.test(n)) {
    const val = Number(n);
    return Number.isFinite(val) ? val : null;
  }
  if (n === '1/2') return 0.5;
  if (n === '1/4') return 0.25;
  if (n === '3/4') return 0.75;
  if (n in SPANISH_NUMBERS) return SPANISH_NUMBERS[n];
  return null;
}

export function stripWakeWord(transcript: string): {
  hadWakeWord: boolean;
  remainder: string;
} {
  const original = String(transcript || '').trim();
  const wakeRegex = /^(?:oye|hola|hey|ei)\s+eliana[\s,.:;-]*/i;
  if (wakeRegex.test(original)) {
    return {
      hadWakeWord: true,
      remainder: original.replace(wakeRegex, '').trim(),
    };
  }
  return { hadWakeWord: false, remainder: original };
}

export function resolveVoiceTabAlias(rawTab?: string | null): CosteoVoiceTabKey | undefined {
  if (!rawTab) return undefined;
  const upper = String(rawTab).trim().toUpperCase() as CosteoVoiceTabKey;
  if (VALID_TABS.has(upper)) return upper;

  const n = normalizeVoiceText(rawTab);
  if (!n) return undefined;

  // Coincidencia exacta primero
  for (const meta of Object.values(COSTEO_VOICE_TAB_META)) {
    if (meta.aliases.some((alias) => alias === n)) return meta.key;
  }

  // Coincidencia por frase contenida (priorizar alias más largos para distinguir "cierre bodega" de "cierre")
  const allAliases = Object.values(COSTEO_VOICE_TAB_META)
    .flatMap((meta) => meta.aliases.map((alias) => ({ key: meta.key, alias })))
    .sort((a, b) => b.alias.length - a.alias.length);

  for (const entry of allAliases) {
    if (n.includes(entry.alias)) return entry.key;
  }

  return undefined;
}

const CHATTER_FILLERS = new Set([
  'eh',
  'em',
  'mmm',
  'ah',
  'aja',
  'aja si',
  'ok',
  'listo',
  'bueno',
  'vale',
  'gracias',
  'si',
  'no',
  'ya',
  'oye',
  'hola',
]);

export function tryResolveLocalFastVoiceCommand(
  transcript: string,
  context: VoiceResolutionContext
): ResolvedVoiceCommandResult | null {
  const { hadWakeWord, remainder } = stripWakeWord(transcript);
  const raw = hadWakeWord ? remainder : String(transcript || '').trim();
  const norm = normalizeVoiceText(raw);
  const horaExacta = formatBogotaExactTime(context.now);

  // Solo palabra gatillo sin comando adicional -> no llama al LLM
  if (hadWakeWord && !norm) {
    return null;
  }

  const lettersOnly = norm.replace(/[^a-z0-9]/g, '');
  if (lettersOnly.length < 2 || CHATTER_FILLERS.has(norm)) {
    return resolveVoiceCommandResult(
      { intent: 'IGNORE_CHATTER', wakeWordDetected: hadWakeWord, rawTranscript: transcript },
      { ...context, usedFastPath: true }
    );
  }

  // PAUSE
  if (
    /^(?:pausa|pausar|silencio|descansa|descansar|termine|ya termine|eso es todo|gracias eliana|detener|parar)(?:\s+por\s+favor)?$/.test(
      norm
    )
  ) {
    return resolveVoiceCommandResult(
      { intent: 'PAUSE', wakeWordDetected: hadWakeWord, rawTranscript: transcript },
      { ...context, usedFastPath: true }
    );
  }

  // WHERE_AM_I
  if (
    /(?:donde estoy|en que pestana estoy|que pestana es esta|cual pestana|en que hoja estoy|donde vamos)/.test(
      norm
    )
  ) {
    return resolveVoiceCommandResult(
      { intent: 'WHERE_AM_I', wakeWordDetected: hadWakeWord, rawTranscript: transcript },
      { ...context, usedFastPath: true }
    );
  }

  // READ_LAST
  const readLastMatch = norm.match(
    /^(?:lee|leeme|dime|repiteme|cuales son|muestra)\s+(?:el\s+|la\s+|los\s+|las\s+)?(?:ultimo|ultima|ultimos|ultimas)(?:\s+(\w+))?(?:\s+(?:ingresos|registros|items|productos))?$/
  );
  if (readLastMatch) {
    const parsedCount = readLastMatch[1] ? parseSpanishNumberToken(readLastMatch[1]) : 1;
    const count = Math.max(1, Math.min(10, Math.round(parsedCount || 1)));
    return resolveVoiceCommandResult(
      { intent: 'READ_LAST', count, wakeWordDetected: hadWakeWord, rawTranscript: transcript },
      { ...context, usedFastPath: true }
    );
  }

  // UNDO_LAST
  const undoMatch = norm.match(
    /^(?:deshacer|deshaz|borra|borrar|elimina|eliminar|quita|quitar|cancela|cancelar)\s+(?:el\s+|la\s+|los\s+|las\s+)?(?:ultimo|ultima|ultimos|ultimas)(?:\s+(\w+))?(?:\s+(?:ingreso|registro|item|ingresos|registros|items))?$/
  );
  if (undoMatch || /^(?:deshacer|deshaz eso|borralo|eliminalo)$/.test(norm)) {
    const parsedCount = undoMatch?.[1] ? parseSpanishNumberToken(undoMatch[1]) : 1;
    const count = Math.max(1, Math.min(5, Math.round(parsedCount || 1)));
    return resolveVoiceCommandResult(
      { intent: 'UNDO_LAST', count, wakeWordDetected: hadWakeWord, rawTranscript: transcript },
      { ...context, usedFastPath: true }
    );
  }

  // SWITCH_TAB (solo comandos puros de cambio de pestaña sin cantidades mezcladas)
  const switchMatch = norm.match(
    /^(?:pasa|pasate|pasame|ir|ve|vete|cambia|cambiate|cambiar|abre|abrir|muestra|vamos)\s+(?:a\s+|para\s+|al\s+|a\s+la\s+)?([a-z\s]+)$/
  );
  if (switchMatch && !/\d/.test(norm) && !/\b(?:y|anota|agrega|registra|pon)\b/.test(norm)) {
    const targetTab = resolveVoiceTabAlias(switchMatch[1]);
    if (targetTab) {
      return resolveVoiceCommandResult(
        {
          intent: 'SWITCH_TAB',
          targetTab,
          wakeWordDetected: hadWakeWord,
          rawTranscript: transcript,
        },
        { ...context, usedFastPath: true }
      );
    }
  }

  // Si es solo el nombre exacto de una pestaña, cambiar a ella
  const directTab = resolveVoiceTabAlias(norm);
  if (
    directTab &&
    COSTEO_VOICE_TAB_META[directTab].aliases.includes(norm) &&
    norm !== 'baja' &&
    norm !== 'amanece'
  ) {
    return resolveVoiceCommandResult(
      {
        intent: 'SWITCH_TAB',
        targetTab: directTab,
        wakeWordDetected: hadWakeWord,
        rawTranscript: transcript,
      },
      { ...context, usedFastPath: true }
    );
  }

  // Charla evidente sin dígitos ni unidades ni palabras de comando
  if (
    horaExacta &&
    /(?:pasame el cuchillo|ya voy|que calor|abre la puerta|apaga la estufa|traeme un tinto|ya salio la mesa|mesa \d+|hola como estas|buenos dias)/.test(
      norm
    )
  ) {
    return resolveVoiceCommandResult(
      { intent: 'IGNORE_CHATTER', wakeWordDetected: hadWakeWord, rawTranscript: transcript },
      { ...context, usedFastPath: true }
    );
  }

  return null;
}

const SYNONYM_MAP: Record<string, string[]> = {
  chicharron: ['tocino', 'chicharron'],
  tocino: ['tocino', 'chicharron'],
  morcilla: ['rellena', 'morcilla'],
  rellena: ['rellena', 'morcilla'],
  churrasco: ['churrasco', 'caracho'],
  caracho: ['churrasco', 'caracho'],
  junca: ['cebolla larga', 'junca'],
  'cebolla larga': ['cebolla larga', 'junca'],
  criolla: ['papa amarilla', 'criolla'],
  capira: ['papa mambera', 'capira'],
  limon: ['limon tahiti', 'limon'],
  chonto: ['tomate chonto', 'chonto'],
  batavia: ['lechuga batavia', 'batavia'],
  pechuga: ['filete de pechuga', 'pechuga'],
  punta: ['punta de anca'],
  'baby beef': ['baby beef', 'lomo viche'],
  huevos: ['huevos frescos', 'huevo'],
  huevo: ['huevos frescos', 'huevo'],
  leche: ['leche entera', 'leche'],
};

function tokenize(text: string): string[] {
  const stop = new Set(['de', 'del', 'la', 'el', 'los', 'las', 'en', 'con', 'para', 'por', 'al']);
  return normalizeVoiceText(text)
    .split(' ')
    .filter((t) => t.length > 1 && !stop.has(t));
}

function diceCoefficient(a: string, b: string): number {
  if (!a || !b) return 0;
  if (a === b) return 1;
  if (a.length < 2 || b.length < 2) return 0;
  const bigrams = new Map<string, number>();
  for (let i = 0; i < a.length - 1; i++) {
    const g = a.slice(i, i + 2);
    bigrams.set(g, (bigrams.get(g) || 0) + 1);
  }
  let hits = 0;
  for (let i = 0; i < b.length - 1; i++) {
    const g = b.slice(i, i + 2);
    const count = bigrams.get(g) || 0;
    if (count > 0) {
      bigrams.set(g, count - 1);
      hits++;
    }
  }
  return (2 * hits) / (a.length - 1 + (b.length - 1));
}

export function scoreCatalogMatch(rawName: string, candidateName: string): number {
  const q = normalizeVoiceText(rawName);
  const c = normalizeVoiceText(candidateName);
  if (!q || !c) return 0;
  if (q === c) return 1;

  // Sinónimos gastronómicos La Finca
  const expanded = SYNONYM_MAP[q];
  if (expanded && expanded.some((syn) => c.includes(syn))) {
    return 0.9;
  }

  if (c.includes(q) && q.length >= 4) {
    return Math.min(0.95, 0.78 + (q.length / Math.max(c.length, 1)) * 0.17);
  }
  if (q.includes(c) && c.length >= 4) {
    return Math.min(0.9, 0.72 + (c.length / Math.max(q.length, 1)) * 0.15);
  }

  const qTokens = tokenize(q);
  const cTokens = tokenize(c);
  if (qTokens.length > 0 && cTokens.length > 0) {
    let matched = 0;
    for (const qt of qTokens) {
      const exactHit = cTokens.some((ct) => ct === qt || ct.startsWith(qt) || qt.startsWith(ct));
      if (exactHit) {
        matched += 1;
      } else {
        const bestFuzzy = Math.max(...cTokens.map((ct) => diceCoefficient(qt, ct)));
        if (bestFuzzy >= 0.72) matched += bestFuzzy * 0.85;
      }
    }
    const tokenScore = matched / Math.max(qTokens.length, cTokens.length * 0.85);
    const charScore = diceCoefficient(q, c);
    return Math.max(charScore, Math.min(0.92, tokenScore));
  }

  return diceCoefficient(q, c);
}

export function matchCatalogItem(
  rawName: string,
  catalog: VoiceCatalogCandidate[],
  activeTab: CosteoVoiceTabKey,
  minScore = 0.62
): { item: VoiceCatalogCandidate; score: number } | null {
  const pool = catalog.filter((item) => {
    if (item.activo === false) return false;
    if (activeTab !== 'CONSUMOS' && item.esPlatoVenta) return false;
    return true;
  });

  let best: { item: VoiceCatalogCandidate; score: number } | null = null;
  for (const item of pool) {
    const score = Math.max(
      scoreCatalogMatch(rawName, item.nombre),
      item.nombre_normalizado ? scoreCatalogMatch(rawName, item.nombre_normalizado) : 0
    );
    if (!best || score > best.score) {
      best = { item, score };
    }
  }

  if (!best || best.score < minScore) return null;
  return { item: best.item, score: Number(best.score.toFixed(3)) };
}

export function resolveVoiceUnitOption(
  item: VoiceCatalogCandidate,
  rawUnit?: string
): { option: PosEquivalenceOption; matchedLabel: string } {
  const options = getPosEquivalenceOptions(item);
  const u = normalizeVoiceText(rawUnit || '');
  const baseUnit = resolveOfficialBaseUnit(item);

  const findById = (id: string) => options.find((o) => o.id === id);

  if (u) {
    if (/(?:porc|porcion|porciones|presa|presas|corte|cortes)/.test(u)) {
      const opt = findById('porcion');
      if (opt) return { option: opt, matchedLabel: opt.shortLabel };
    }
    if (/(?:medio panal|1\/2 panal)/.test(u)) {
      const opt = findById('panal15');
      if (opt) return { option: opt, matchedLabel: opt.shortLabel };
    }
    if (/(?:panal|panales|cubeta|cubetas)/.test(u)) {
      const opt = findById('panal30');
      if (opt) return { option: opt, matchedLabel: opt.shortLabel };
    }
    if (/(?:arroba|arrobas|@)/.test(u)) {
      const opt = findById('arroba');
      if (opt) return { option: opt, matchedLabel: opt.shortLabel };
    }
    if (/(?:bulto|bultos|saco|sacos)/.test(u)) {
      const opt = findById('bulto50');
      if (opt) return { option: opt, matchedLabel: opt.shortLabel };
    }
    if (/(?:libra|libras|lb|lbs)/.test(u)) {
      const opt = findById('lb');
      if (opt) return { option: opt, matchedLabel: opt.shortLabel };
    }
    if (/(?:gramo|gramos|gr|grs|\bg\b)/.test(u)) {
      const opt = findById('gr');
      if (opt) return { option: opt, matchedLabel: opt.shortLabel };
    }
    if (/(?:kilo|kilos|kilogramo|kilogramos|kg|kls)/.test(u)) {
      const opt = findById('kg');
      if (opt) return { option: opt, matchedLabel: opt.shortLabel };
    }
    if (/(?:paca|pacas)/.test(u)) {
      const opt = findById('paca6');
      if (opt) return { option: opt, matchedLabel: opt.shortLabel };
    }
    if (/(?:bolsa|bolsas|litro|litros|lt|lts)/.test(u)) {
      const opt = findById('bolsa');
      if (opt) return { option: opt, matchedLabel: opt.shortLabel };
    }
    if (/(?:caja\s*x?\s*24|canasta\s*24)/.test(u)) {
      const opt = findById('caja24');
      if (opt) return { option: opt, matchedLabel: opt.shortLabel };
    }
    if (/(?:caja\s*x?\s*12|docena)/.test(u)) {
      const opt = findById('caja12');
      if (opt) return { option: opt, matchedLabel: opt.shortLabel };
    }
    if (/(?:und|unidad|unidades|plato|platos|paq|paquete|paquetes|tarro|tarros|botella|botellas)/.test(u)) {
      const opt = findById('und') || findById('base');
      if (opt) return { option: opt, matchedLabel: opt.shortLabel };
    }
  }

  // Default: opción por unidad base o primera opción (ej. Porción para carnes o Und para chorizo/huevos)
  const exactBase = options.find(
    (o) => normalizeVoiceText(o.baseUnit) === normalizeVoiceText(baseUnit) && o.factorToBase === 1
  );
  const chosen = exactBase || options[0];
  return { option: chosen, matchedLabel: chosen.shortLabel };
}

export function resolveOfficialUnitPrice(
  item: VoiceCatalogCandidate,
  preciosVigentes?: Record<string, { unitPrice?: number } | number>
): number {
  const fromMap = preciosVigentes?.[item.id];
  if (typeof fromMap === 'number' && Number.isFinite(fromMap) && fromMap > 0) {
    return Math.round(fromMap);
  }
  if (
    fromMap &&
    typeof fromMap === 'object' &&
    Number.isFinite(Number(fromMap.unitPrice)) &&
    Number(fromMap.unitPrice) > 0
  ) {
    return Math.round(Number(fromMap.unitPrice));
  }
  const catKg = Number(item.costo_unitario_kg || 0);
  if (Number.isFinite(catKg) && catKg > 0) return Math.round(catKg);
  const catBase = Number(item.costo_unitario_base || 0);
  if (Number.isFinite(catBase) && catBase > 0) return Math.round(catBase);
  return 0;
}

function buildVoiceObservaciones(params: {
  qtyInput: number;
  option: PosEquivalenceOption;
  horaExacta: string;
  responsable?: string;
  motivo?: string;
}): string {
  const parts: string[] = [];
  if (params.option.factorToBase !== 1) {
    parts.push(`(${params.qtyInput} ${params.option.shortLabel})`);
  }
  if (params.responsable?.trim()) {
    parts.push(`Resp: ${params.responsable.trim()}`);
  }
  if (params.motivo?.trim()) {
    parts.push(`Motivo: ${params.motivo.trim()}`);
  }
  parts.push(`[VOZ ${params.horaExacta}]`);
  return parts.join(' · ');
}

export function resolveVoiceItemsAgainstCatalog(
  rawItems: RawVoiceItemExtraction[],
  context: VoiceResolutionContext
): { resolved: ResolvedVoiceItem[]; unresolved: UnresolvedVoiceItem[] } {
  const horaExacta = formatBogotaExactTime(context.now);
  const resolved: ResolvedVoiceItem[] = [];
  const unresolved: UnresolvedVoiceItem[] = [];

  for (const rawItem of rawItems || []) {
    const rawName = String(rawItem?.rawName || '').trim();
    const quantity = parseSpanishNumberToken(rawItem?.quantity);

    if (!rawName || quantity === null || quantity <= 0) {
      unresolved.push({
        rawName: rawName || 'Desconocido',
        quantity: quantity || 0,
        rawUnit: rawItem?.rawUnit,
        reason: 'Cantidad o nombre inválido',
      });
      continue;
    }

    const match = matchCatalogItem(rawName, context.catalog, context.activeTab);
    if (!match) {
      unresolved.push({
        rawName,
        quantity,
        rawUnit: rawItem?.rawUnit,
        reason: 'No encontrado en catálogo oficial',
      });
      continue;
    }

    const { option } = resolveVoiceUnitOption(match.item, rawItem.rawUnit);
    const baseQty = Number((quantity * option.factorToBase).toFixed(4));
    const unitPrice = resolveOfficialUnitPrice(match.item, context.preciosVigentes);
    const total = Math.round(baseQty * unitPrice);
    const observaciones = buildVoiceObservaciones({
      qtyInput: quantity,
      option,
      horaExacta,
      responsable: rawItem.responsable,
      motivo: rawItem.motivo,
    });

    resolved.push({
      insumoId: match.item.id,
      nombre: match.item.nombre,
      categoria:
        context.activeTab === 'CONSUMOS'
          ? match.item.esPlatoVenta
            ? 'Consumido de Productos para la Venta'
            : 'Consumido del Catálogo de Insumos y Carne'
          : match.item.categoria || 'Verduras e Insumos',
      esPlatoVenta: match.item.esPlatoVenta,
      qtyInput: quantity,
      rawUnit: rawItem.rawUnit || option.shortLabel,
      eqId: option.id,
      eqShortLabel: option.shortLabel,
      factorToBase: option.factorToBase,
      baseQty,
      baseUnit: option.baseUnit,
      unitPrice,
      total,
      observaciones,
      horaExacta,
      score: match.score,
    });
  }

  return { resolved, unresolved };
}

function formatCopShort(value: number): string {
  const rounded = Math.round(Number(value || 0));
  return `${rounded.toLocaleString('es-CO')} pesos`;
}

export function buildVoiceTtsConfirmation(result: ResolvedVoiceCommandResult): string | null {
  if (result.intent === 'IGNORE_CHATTER') return null;

  if (result.intent === 'PAUSE') {
    return 'Sesión en pausa. Di Oye Eliana para continuar.';
  }

  if (result.intent === 'SWITCH_TAB') {
    const label = result.targetTab ? COSTEO_VOICE_TAB_META[result.targetTab].label : 'esta pestaña';
    return `Listo, estás en ${label}.`;
  }

  if (result.intent === 'WHERE_AM_I') {
    const summary = result.whereAmISummary;
    if (!summary) return 'No hay pestaña activa.';
    return `Estás en ${summary.tabLabel}, ${summary.count} registros por ${formatCopShort(summary.total)}.`;
  }

  if (result.intent === 'READ_LAST') {
    if (result.readEntries.length === 0) return 'No hay registros recientes en esta pestaña.';
    const first = result.readEntries[0];
    if (result.readEntries.length === 1) {
      return `Último: ${first.nombre}, ${first.cantidad} ${first.unidad}, ${formatCopShort(first.total)}.`;
    }
    const brief = result.readEntries
      .slice(0, 3)
      .map((e) => `${e.nombre} ${e.cantidad} ${e.unidad}`)
      .join(', ');
    return `Últimos ${result.readEntries.length}: ${brief}.`;
  }

  if (result.intent === 'UNDO_LAST') {
    if (result.undoRegistroIds.length === 0) return 'No hay nada para deshacer.';
    return result.undoRegistroIds.length === 1
      ? 'Último registro eliminado.'
      : `${result.undoRegistroIds.length} registros eliminados.`;
  }

  if (result.intent === 'CORRECT_ITEM') {
    if (!result.correction) return 'No encontré el registro reciente para corregir.';
    const c = result.correction;
    return `Corregido: ${c.nombre}, ${c.newBaseQty} ${c.newBaseUnit}, ${formatCopShort(c.newTotal)}.`;
  }

  // ADD_ITEMS
  if (result.items.length === 1 && result.unresolvedItems.length === 0) {
    const it = result.items[0];
    return `Registrado: ${it.nombre}, ${it.baseQty} ${it.baseUnit}, ${formatCopShort(it.total)}.`;
  }
  if (result.items.length > 1) {
    const total = result.items.reduce((acc, it) => acc + it.total, 0);
    const unresolvedSuffix =
      result.unresolvedItems.length > 0
        ? ` Sin encontrar ${result.unresolvedItems[0].rawName}.`
        : '';
    return `${result.items.length} ítems registrados por ${formatCopShort(total)}.${unresolvedSuffix}`;
  }
  if (result.unresolvedItems.length > 0) {
    return `No encontré ${result.unresolvedItems[0].rawName} en el catálogo.`;
  }
  return 'No entendí ningún insumo.';
}

export function resolveVoiceCommandResult(
  rawPayload: RawVoiceCommandPayload,
  context: VoiceResolutionContext
): ResolvedVoiceCommandResult {
  const horaExacta = formatBogotaExactTime(context.now);
  const usedFastPath = Boolean(context.usedFastPath);
  const intent: CosteoVoiceIntentType = VALID_INTENTS.has(rawPayload?.intent)
    ? rawPayload.intent
    : 'IGNORE_CHATTER';
  const recent = Array.isArray(context.recentEntries) ? context.recentEntries : [];

  const base: ResolvedVoiceCommandResult = {
    intent,
    shouldSave: false,
    items: [],
    unresolvedItems: [],
    undoRegistroIds: [],
    readEntries: [],
    ttsMessage: null,
    horaExacta,
    usedFastPath,
  };

  if (intent === 'IGNORE_CHATTER' || intent === 'PAUSE') {
    base.ttsMessage = buildVoiceTtsConfirmation(base);
    return base;
  }

  if (intent === 'SWITCH_TAB') {
    const targetTab = resolveVoiceTabAlias(rawPayload.targetTab);
    if (!targetTab) {
      base.intent = 'IGNORE_CHATTER';
      base.ttsMessage = null;
      return base;
    }
    base.targetTab = targetTab;
    base.ttsMessage = buildVoiceTtsConfirmation(base);
    return base;
  }

  if (intent === 'WHERE_AM_I') {
    const meta = COSTEO_VOICE_TAB_META[context.activeTab];
    const count = context.tabCount ?? recent.filter((r) => !r.tab || r.tab === context.activeTab).length;
    const total =
      context.tabTotal ??
      recent
        .filter((r) => !r.tab || r.tab === context.activeTab)
        .reduce((acc, r) => acc + Number(r.total || 0), 0);
    base.whereAmISummary = {
      tab: context.activeTab,
      tabLabel: meta.label,
      fecha: context.fecha,
      count,
      total: Math.round(total),
    };
    base.ttsMessage = buildVoiceTtsConfirmation(base);
    return base;
  }

  if (intent === 'READ_LAST') {
    const count = Math.max(1, Math.min(10, Math.round(Number(rawPayload.count || 1))));
    base.readEntries = recent.slice(0, count);
    base.ttsMessage = buildVoiceTtsConfirmation(base);
    return base;
  }

  if (intent === 'UNDO_LAST') {
    const count = Math.max(1, Math.min(5, Math.round(Number(rawPayload.count || 1))));
    base.undoRegistroIds = recent
      .slice(0, count)
      .map((r) => r.id)
      .filter(Boolean);
    base.ttsMessage = buildVoiceTtsConfirmation(base);
    return base;
  }

  if (intent === 'CORRECT_ITEM') {
    const targetName = String(rawPayload.correctionTarget || '').trim();
    const newQtyInput = parseSpanishNumberToken(rawPayload.correctionQuantity);

    if (newQtyInput === null || newQtyInput <= 0 || recent.length === 0) {
      base.ttsMessage = buildVoiceTtsConfirmation(base);
      return base;
    }

    let matchedEntry: VoiceRecentEntry | undefined;
    if (!targetName || /^(?:ultimo|ultima|anterior|ese|esa)$/.test(normalizeVoiceText(targetName))) {
      matchedEntry = recent[0];
    } else {
      let bestScore = 0;
      for (const entry of recent) {
        const sc = scoreCatalogMatch(targetName, entry.nombre);
        if (sc > bestScore) {
          bestScore = sc;
          matchedEntry = entry;
        }
      }
      if (bestScore < 0.55) matchedEntry = undefined;
    }

    if (!matchedEntry) {
      base.ttsMessage = buildVoiceTtsConfirmation(base);
      return base;
    }

    const catMatch =
      (matchedEntry.insumoId
        ? context.catalog.find((c) => c.id === matchedEntry!.insumoId)
        : undefined) || matchCatalogItem(matchedEntry.nombre, context.catalog, context.activeTab)?.item;

    if (catMatch) {
      const { option } = resolveVoiceUnitOption(catMatch, rawPayload.correctionUnit || matchedEntry.unidad);
      const newBaseQty = Number((newQtyInput * option.factorToBase).toFixed(4));
      const newUnitPrice = resolveOfficialUnitPrice(catMatch, context.preciosVigentes);
      const newTotal = Math.round(newBaseQty * newUnitPrice);
      base.correction = {
        targetRegistroId: matchedEntry.id,
        nombre: catMatch.nombre,
        previousQty: matchedEntry.cantidad,
        previousTotal: matchedEntry.total,
        newBaseQty,
        newBaseUnit: option.baseUnit,
        newUnitPrice,
        newTotal,
        observaciones: buildVoiceObservaciones({ qtyInput: newQtyInput, option, horaExacta }),
        horaExacta,
      };
    } else {
      const approxUnitPrice =
        matchedEntry.cantidad > 0 ? Math.round(matchedEntry.total / matchedEntry.cantidad) : 0;
      const newTotal = Math.round(newQtyInput * approxUnitPrice);
      base.correction = {
        targetRegistroId: matchedEntry.id,
        nombre: matchedEntry.nombre,
        previousQty: matchedEntry.cantidad,
        previousTotal: matchedEntry.total,
        newBaseQty: newQtyInput,
        newBaseUnit: matchedEntry.unidad,
        newUnitPrice: approxUnitPrice,
        newTotal,
        observaciones: `[VOZ ${horaExacta}]`,
        horaExacta,
      };
    }
    base.ttsMessage = buildVoiceTtsConfirmation(base);
    return base;
  }

  // ADD_ITEMS
  const { resolved, unresolved } = resolveVoiceItemsAgainstCatalog(
    rawPayload.items || [],
    context
  );
  base.items = resolved;
  base.unresolvedItems = unresolved;
  base.shouldSave = resolved.length > 0;
  base.ttsMessage = buildVoiceTtsConfirmation(base);
  return base;
}

const OFFLINE_COMPLEX_NLU_GUARD_REGEX =
  /\b(?:menos|mitad\s+de|doble\s+de|triple\s+de|ayer|anteayer|no\s+recuerdo|creo\s+que|entre\s+\d+|dividido)\b/;

const OFFLINE_UNIT_TOKEN_SOURCE =
  '(?:medio\\s+panal|1\\/2\\s+panal|caja\\s*x?\\s*24|canasta\\s*24|caja\\s*x?\\s*12|porciones|porcion|porc|presas|presa|cortes|corte|panales|panal|cubetas|cubeta|arrobas|arroba|bultos|bulto|sacos|saco|libras|libra|lbs|lb|kilogramos|kilogramo|kilos|kilo|kls|kg|gramos|gramo|grs|gr|g|pacas|paca|bolsas|bolsa|litros|litro|lts|lt|docenas|docena|unidades|unidad|unds|und|platos|plato|paquetes|paquete|paq|tarros|tarro|botellas|botella)';

const OFFLINE_LEADING_VERB_REGEX =
  /^(?:anota|anotame|anotar|agrega|agregame|agregar|registra|registrame|registrar|apunta|apuntame|apuntar|pon|ponme|poner|suma|sumame|mete|cuenta|hay|quedan|quedaron|son)\s+/;

const SPANISH_TENS_SET = new Set([
  'treinta',
  'cuarenta',
  'cincuenta',
  'sesenta',
  'setenta',
  'ochenta',
  'noventa',
]);

const SPANISH_ONES_SET = new Set([
  'un',
  'uno',
  'una',
  'dos',
  'tres',
  'cuatro',
  'cinco',
  'seis',
  'siete',
  'ocho',
  'nueve',
]);

export function parseSpanishNumberPhrase(rawPhrase?: string | number | null): number | null {
  if (typeof rawPhrase === 'number' && Number.isFinite(rawPhrase)) return rawPhrase;
  const direct = parseSpanishNumberToken(rawPhrase);
  if (direct !== null) return direct;

  const norm = normalizeVoiceText(String(rawPhrase || '')).replace(/,/g, '.');
  if (!norm) return null;

  const halfMatch = norm.match(/^(.+?)\s+y\s+(?:medio|media)$/);
  if (halfMatch) {
    const baseVal = parseSpanishNumberPhrase(halfMatch[1]);
    if (baseVal !== null && baseVal > 0) return Number((baseVal + 0.5).toFixed(4));
  }

  const tensOnesMatch = norm.match(/^([a-z]+)\s+y\s+([a-z]+)$/);
  if (
    tensOnesMatch &&
    SPANISH_TENS_SET.has(tensOnesMatch[1]) &&
    SPANISH_ONES_SET.has(tensOnesMatch[2])
  ) {
    const tens = SPANISH_NUMBERS[tensOnesMatch[1]] || 0;
    const ones = SPANISH_NUMBERS[tensOnesMatch[2]] || 0;
    return tens + ones;
  }

  const hundredPlusMatch = norm.match(/^ciento\s+(.+)$/);
  if (hundredPlusMatch) {
    const rest = parseSpanishNumberPhrase(hundredPlusMatch[1]);
    if (rest !== null && rest > 0 && rest < 100) return 100 + rest;
  }

  return null;
}

function splitOfflineDictationClauses(normalizedBody: string): string[] {
  // Proteger "<decena> y <unidad>" y "y medio/media" antes de separar cláusulas por " y "
  let protectedText = normalizedBody.replace(
    /\b(treinta|cuarenta|cincuenta|sesenta|setenta|ochenta|noventa)\s+y\s+(un|uno|una|dos|tres|cuatro|cinco|seis|siete|ocho|nueve)\b/g,
    '$1__Y_NUM__$2'
  );
  protectedText = protectedText.replace(/\by\s+(medio|media)\b/g, '__Y_HALF__$1');

  const rawParts = protectedText
    .split(/(?:\s*[,;]\s*|\s+(?:y|mas|tambien)\s+)/)
    .map((part) =>
      part
        .replace(/__Y_NUM__/g, ' y ')
        .replace(/__Y_HALF__/g, ' y ')
        .replace(OFFLINE_LEADING_VERB_REGEX, '')
        .trim()
    )
    .filter(Boolean);

  return rawParts;
}

function extractClauseMetadata(
  clause: string,
  activeTab: CosteoVoiceTabKey
): { core: string; motivo?: string; responsable?: string } {
  let core = clause;
  let motivo: string | undefined;
  let responsable: string | undefined;

  const motivoMatch = core.match(
    /\s+(?:por\s+motivo\s+|motivo\s+|por\s+)(vencido|vencida|danado|danada|desperdicio|quemado|malo|mala)$/
  );
  if (motivoMatch && motivoMatch.index !== undefined) {
    motivo = motivoMatch[1];
    core = core.slice(0, motivoMatch.index).trim();
  }

  const respRegex =
    activeTab === 'CONSUMOS'
      ? /\s+(?:responsable|para)\s+([a-z]{3,}(?:\s+[a-z]{3,})?)$/
      : /\s+responsable\s+([a-z]{3,}(?:\s+[a-z]{3,})?)$/;
  const respMatch = core.match(respRegex);
  if (respMatch && respMatch.index !== undefined && respMatch[1] !== 'asar') {
    responsable = respMatch[1];
    core = core.slice(0, respMatch.index).trim();
  }

  return { core, motivo, responsable };
}

function parseSingleOfflineItemClause(
  rawClause: string,
  activeTab: CosteoVoiceTabKey
): RawVoiceItemExtraction | null {
  const cleaned = rawClause.replace(OFFLINE_LEADING_VERB_REGEX, '').trim();
  if (!cleaned) return null;

  const { core, motivo, responsable } = extractClauseMetadata(cleaned, activeTab);
  if (!core) return null;

  // Caso especial: "medio panal de huevos" -> 1 medio panal (15 Und)
  const halfPanalLead = core.match(/^(?:medio\s+panal|1\/2\s+panal)(?:\s+de)?\s+(.+)$/);
  if (halfPanalLead) {
    return {
      rawName: halfPanalLead[1].trim(),
      quantity: 1,
      rawUnit: 'medio panal',
      motivo,
      responsable,
    };
  }

  // Caso: "<unidad> y medio/media de <insumo>" (ej. "kilo y medio de tomate")
  const unitAndHalfRegex = new RegExp(
    `^(?:un\\s+|una\\s+)?(${OFFLINE_UNIT_TOKEN_SOURCE})\\s+y\\s+(?:medio|media)(?:\\s+de)?\\s+(.+)$`
  );
  const unitAndHalfMatch = core.match(unitAndHalfRegex);
  if (unitAndHalfMatch) {
    return {
      rawName: unitAndHalfMatch[2].trim(),
      quantity: 1.5,
      rawUnit: unitAndHalfMatch[1].trim(),
      motivo,
      responsable,
    };
  }

  // Caso: "<numero> <unidad> y medio/media [de] <insumo>" (ej. "dos kilos y medio de tomate")
  const qtyUnitHalfRegex = new RegExp(
    `^(.+?)\\s+(${OFFLINE_UNIT_TOKEN_SOURCE})\\s+y\\s+(?:medio|media)(?:\\s+de)?\\s+(.+)$`
  );
  const qtyUnitHalfMatch = core.match(qtyUnitHalfRegex);
  if (qtyUnitHalfMatch) {
    const qtyBase = parseSpanishNumberPhrase(qtyUnitHalfMatch[1]);
    if (qtyBase !== null && qtyBase > 0) {
      return {
        rawName: qtyUnitHalfMatch[3].trim(),
        quantity: Number((qtyBase + 0.5).toFixed(4)),
        rawUnit: qtyUnitHalfMatch[2].trim(),
        motivo,
        responsable,
      };
    }
  }

  // Caso: "medio/media <unidad> [de] <insumo>" (ej. "medio kilo de limon")
  const halfUnitRegex = new RegExp(
    `^(?:medio|media|1\\/2)\\s+(${OFFLINE_UNIT_TOKEN_SOURCE})(?:\\s+de)?\\s+(.+)$`
  );
  const halfUnitMatch = core.match(halfUnitRegex);
  if (halfUnitMatch) {
    return {
      rawName: halfUnitMatch[2].trim(),
      quantity: 0.5,
      rawUnit: halfUnitMatch[1].trim(),
      motivo,
      responsable,
    };
  }

  // Caso A: "<cantidad> <unidad> [de] <insumo>"
  const tokens = core.split(' ');
  for (let numLen = Math.min(4, tokens.length - 1); numLen >= 1; numLen--) {
    const numCandidate = tokens.slice(0, numLen).join(' ');
    const qty = parseSpanishNumberPhrase(numCandidate);
    if (qty === null || qty <= 0) continue;

    const rest = tokens.slice(numLen).join(' ').trim();
    if (!rest) continue;

    const unitAndNameRegex = new RegExp(
      `^(${OFFLINE_UNIT_TOKEN_SOURCE})(?:\\s+de)?\\s+(.+)$`
    );
    const unitMatch = rest.match(unitAndNameRegex);
    if (unitMatch) {
      return {
        rawName: unitMatch[2].trim(),
        quantity: qty,
        rawUnit: unitMatch[1].trim(),
        motivo,
        responsable,
      };
    }

    // Caso B: "<cantidad> [de] <insumo>" (unidad implícita por catálogo)
    const bareName = rest.replace(/^de\s+/, '').trim();
    if (bareName.length >= 2) {
      return {
        rawName: bareName,
        quantity: qty,
        motivo,
        responsable,
      };
    }
  }

  // Caso C: "<insumo> <cantidad> [<unidad>]" (ej. "punta de anca 10 porciones", "tomate chonto cuatro kilos")
  const trailingUnitRegex = new RegExp(`^(.+?)\\s+(${OFFLINE_UNIT_TOKEN_SOURCE})$`);
  const trailingUnitMatch = core.match(trailingUnitRegex);
  const withoutTrailingUnit = trailingUnitMatch ? trailingUnitMatch[1].trim() : core;
  const trailingUnit = trailingUnitMatch ? trailingUnitMatch[2].trim() : undefined;

  const revTokens = withoutTrailingUnit.split(' ');
  for (let numLen = Math.min(4, revTokens.length - 1); numLen >= 1; numLen--) {
    const numPart = revTokens.slice(revTokens.length - numLen).join(' ');
    const namePart = revTokens.slice(0, revTokens.length - numLen).join(' ').trim();
    if (!namePart || namePart.length < 2) continue;
    const qty = parseSpanishNumberPhrase(numPart);
    if (qty !== null && qty > 0) {
      return {
        rawName: namePart,
        quantity: qty,
        rawUnit: trailingUnit,
        motivo,
        responsable,
      };
    }
  }

  return null;
}

export function formatOfflineSavedTtsMessage(
  result: ResolvedVoiceCommandResult,
  activeTab: CosteoVoiceTabKey
): string | null {
  if (result.intent === 'ADD_ITEMS' && result.items.length > 0) {
    const tabKey = result.targetTab || activeTab;
    const tabLabel = COSTEO_VOICE_TAB_META[tabKey].label;
    const first = result.items[0];
    if (result.items.length === 1) {
      return `Guardado sin red en ${tabLabel}: ${first.nombre}, ${first.baseQty} ${first.baseUnit}.`;
    }
    return `Guardado sin red en ${tabLabel}: ${result.items.length} ítems (${first.nombre}, ${first.baseQty} ${first.baseUnit} y más).`;
  }
  return result.ttsMessage;
}

export interface OfflineDictationOptions {
  announceOfflineSave?: boolean;
}

/**
 * Parser local determinístico (<5ms, 0 red) para cuarto frío / operación sin Wi-Fi.
 * Resuelve comandos rápidos, correcciones simples y dictados estándar de insumos
 * contra `catalogo_insumos` usando precios oficiales vigentes y sellando `[VOZ HH:mm:ss]`.
 * Si la frase requiere razonamiento NLU complejo o contiene insumos desconocidos,
 * retorna `null` para que la cola offline la difiera como `DEFERRED_TRANSCRIPT`.
 */
export function tryResolveOfflineCatalogDictation(
  transcript: string,
  context: VoiceResolutionContext,
  options?: OfflineDictationOptions
): ResolvedVoiceCommandResult | null {
  const fast = tryResolveLocalFastVoiceCommand(transcript, context);
  if (fast) {
    return fast;
  }

  if (!Array.isArray(context.catalog) || context.catalog.length === 0) {
    return null;
  }

  const { hadWakeWord, remainder } = stripWakeWord(transcript);
  const rawBody = hadWakeWord ? remainder : String(transcript || '').trim();
  const norm = normalizeVoiceText(rawBody);
  if (!norm || OFFLINE_COMPLEX_NLU_GUARD_REGEX.test(norm)) {
    return null;
  }

  // Corrección simple offline: "corrige punta de anca a 12 porciones"
  const corrMatch = norm.match(
    /^(?:corrige|corregir|ajusta|ajustar)\s+(.+?)\s+(?:a|por)\s+(.+)$/
  );
  if (corrMatch) {
    const targetName = corrMatch[1].trim();
    const rhs = corrMatch[2].trim();
    const unitTailRegex = new RegExp(`^(.+?)\\s+(${OFFLINE_UNIT_TOKEN_SOURCE})$`);
    const unitTail = rhs.match(unitTailRegex);
    const qtyVal = parseSpanishNumberPhrase(unitTail ? unitTail[1] : rhs);
    if (qtyVal !== null && qtyVal > 0) {
      const corrRes = resolveVoiceCommandResult(
        {
          intent: 'CORRECT_ITEM',
          correctionTarget: targetName,
          correctionQuantity: qtyVal,
          correctionUnit: unitTail ? unitTail[2] : undefined,
          wakeWordDetected: hadWakeWord,
          rawTranscript: transcript,
        },
        { ...context, usedFastPath: true }
      );
      if (corrRes.correction) {
        return corrRes;
      }
    }
    return null;
  }

  let effectiveTab: CosteoVoiceTabKey = context.activeTab;
  let explicitTargetTab: CosteoVoiceTabKey | undefined;
  let dictationBody = norm.replace(OFFLINE_LEADING_VERB_REGEX, '').trim();

  // Soportar prefijo de pestaña inline: "en bodega diez porciones de punta de anca"
  for (const meta of Object.values(COSTEO_VOICE_TAB_META)) {
    const sortedAliases = [...meta.aliases].sort((a, b) => b.length - a.length);
    for (const alias of sortedAliases) {
      if (alias === 'baja' || alias === 'amanece') continue;
      const prefix = `en ${alias} `;
      if (dictationBody.startsWith(prefix)) {
        effectiveTab = meta.key;
        explicitTargetTab = meta.key;
        dictationBody = dictationBody
          .slice(prefix.length)
          .replace(OFFLINE_LEADING_VERB_REGEX, '')
          .trim();
        break;
      }
    }
    if (explicitTargetTab) break;
  }

  const clauses = splitOfflineDictationClauses(dictationBody);
  if (clauses.length === 0) return null;

  const extractedItems: RawVoiceItemExtraction[] = [];
  for (const clause of clauses) {
    const parsed = parseSingleOfflineItemClause(clause, effectiveTab);
    if (!parsed) {
      return null;
    }
    extractedItems.push(parsed);
  }

  const resolved = resolveVoiceCommandResult(
    {
      intent: 'ADD_ITEMS',
      items: extractedItems,
      wakeWordDetected: hadWakeWord,
      rawTranscript: transcript,
    },
    {
      ...context,
      activeTab: effectiveTab,
      usedFastPath: true,
    }
  );

  if (resolved.items.length === 0 || resolved.unresolvedItems.length > 0) {
    return null;
  }

  if (explicitTargetTab && explicitTargetTab !== context.activeTab) {
    resolved.targetTab = explicitTargetTab;
  }

  if (options?.announceOfflineSave) {
    resolved.ttsMessage = formatOfflineSavedTtsMessage(resolved, effectiveTab);
  }

  return resolved;
}

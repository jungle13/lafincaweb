import { NextResponse } from 'next/server';
import { GoogleGenerativeAI } from '@google/generative-ai';
import { supabase } from '@/lib/supabase';
import {
  COSTEO_VOICE_TAB_META,
  resolveVoiceCommandResult,
  resolveVoiceTabAlias,
  tryResolveLocalFastVoiceCommand,
  type CosteoVoiceTabKey,
  type RawVoiceCommandPayload,
  type VoiceCatalogCandidate,
  type VoiceRecentEntry,
} from '@/lib/costeoVoiceEngine';

export const dynamic = 'force-dynamic';

const GEMINI_MODEL = 'gemini-2.5-flash-lite';
const CATALOG_CACHE_TTL_MS = 60_000;

let cachedInsumos: VoiceCatalogCandidate[] | null = null;
let cachedInsumosExpiry = 0;
let cachedProductosVenta: VoiceCatalogCandidate[] | null = null;
let cachedProductosExpiry = 0;

async function getVoiceCatalog(includeProductosVenta: boolean): Promise<VoiceCatalogCandidate[]> {
  const now = Date.now();
  if (!cachedInsumos || now >= cachedInsumosExpiry) {
    const { data, error } = await supabase
      .from('catalogo_insumos')
      .select(
        'id, codigo, nombre, nombre_normalizado, categoria, unidad_medida, tipo_medida, es_carne, peso_estandar_porcion_kg, costo_unitario_kg, activo'
      )
      .eq('activo', true);
    if (!error && data) {
      cachedInsumos = data.map((row: any) => ({
        id: row.id,
        codigo: row.codigo,
        nombre: row.nombre,
        nombre_normalizado: row.nombre_normalizado,
        categoria: row.categoria,
        unidad_medida: row.unidad_medida,
        tipo_medida: row.tipo_medida,
        es_carne: Boolean(row.es_carne),
        peso_estandar_porcion_kg: Number(row.peso_estandar_porcion_kg || 0),
        costo_unitario_kg: Number(row.costo_unitario_kg || 0),
        activo: row.activo !== false,
      }));
      cachedInsumosExpiry = now + CATALOG_CACHE_TTL_MS;
    } else if (!cachedInsumos) {
      cachedInsumos = [];
    }
  }

  if (!includeProductosVenta) {
    return cachedInsumos;
  }

  if (!cachedProductosVenta || now >= cachedProductosExpiry) {
    const { data, error } = await supabase
      .from('productos_venta')
      .select('id, codigo, nombre, categoria, unidad, precio_total, precio_neto, activo')
      .eq('activo', true);
    if (!error && data) {
      cachedProductosVenta = data.map((row: any) => ({
        id: row.id,
        codigo: row.codigo,
        nombre: row.nombre,
        categoria: row.categoria || 'Consumido de Productos para la Venta',
        unidad_medida: row.unidad || 'Und',
        costo_unitario_kg: Number(row.precio_total || row.precio_neto || 0),
        esPlatoVenta: true,
        activo: row.activo !== false,
      }));
      cachedProductosExpiry = now + CATALOG_CACHE_TTL_MS;
    } else if (!cachedProductosVenta) {
      cachedProductosVenta = [];
    }
  }

  return [...cachedInsumos, ...cachedProductosVenta];
}

function buildCompactCatalogIndex(catalog: VoiceCatalogCandidate[]): string {
  // Sin precios ni UUIDs largos para ahorrar tokens Free Tier y prohibir precios generados por IA
  return catalog
    .slice(0, 260)
    .map((item) => item.nombre)
    .join(' | ');
}

function normalizeAudioMimeType(rawMime?: string): string {
  const clean = String(rawMime || 'audio/webm')
    .split(';')[0]
    .trim()
    .toLowerCase();
  const allowed = new Set([
    'audio/webm',
    'audio/mp4',
    'audio/m4a',
    'audio/ogg',
    'audio/wav',
    'audio/mpeg',
    'audio/mp3',
    'audio/aac',
    'audio/flac',
  ]);
  if (allowed.has(clean)) return clean === 'audio/m4a' ? 'audio/mp4' : clean;
  return 'audio/webm';
}

function stripDataUrlPrefix(base64: string): string {
  const trimmed = String(base64 || '').trim();
  const commaIdx = trimmed.indexOf('base64,');
  return commaIdx >= 0 ? trimmed.slice(commaIdx + 7).trim() : trimmed;
}

function buildSystemPrompt(params: {
  activeTab: CosteoVoiceTabKey;
  catalogIndex: string;
  recentEntries: VoiceRecentEntry[];
}): string {
  const tabLabel = COSTEO_VOICE_TAB_META[params.activeTab].label;
  const recentText =
    params.recentEntries.length > 0
      ? params.recentEntries
          .slice(0, 5)
          .map((e, i) => `${i + 1}. ${e.nombre} (${e.cantidad} ${e.unidad})`)
          .join('; ')
      : 'Ninguno';

  return [
    'Eres el parser estructurado de comandos de voz de inventario y costeo diario de La Finca (Colombia).',
    'Responde EXCLUSIVAMENTE un objeto JSON válido con este schema exacto (NUNCA incluyas precios, costos ni totales):',
    '{"intent":"ADD_ITEMS|SWITCH_TAB|WHERE_AM_I|READ_LAST|UNDO_LAST|CORRECT_ITEM|PAUSE|IGNORE_CHATTER","targetTab":"COCINA_APERTURA|TRASLADOS|DEVOLUCIONES|COCINA_CIERRE|CONSUMOS|MERMAS|BODEGA|null","items":[{"rawName":"string","quantity":number,"rawUnit":"string","motivo":"string?","responsable":"string?"}],"count":number,"correctionTarget":"string?","correctionQuantity":number,"correctionUnit":"string?","rawTranscript":"string?"}',
    'Reglas estrictas:',
    '- Charla casual, saludos, gritos de cocina, órdenes a meseros, ruido o frases sin cantidad/acción de inventario => intent="IGNORE_CHATTER".',
    '- Si el audio está en silencio o es ruido ininteligible => intent="IGNORE_CHATTER", rawTranscript="".',
    '- Si viene audio, transcribe lo dicho en rawTranscript.',
    '- En ADD_ITEMS puedes extraer 1..N ítems en una misma frase.',
    '- Si la frase menciona un insumo del catálogo aproximado, respeta el nombre cercano o el dicho.',
    `Pestaña activa: ${params.activeTab} (${tabLabel}).`,
    `Últimos registros de sesión: ${recentText}.`,
    `Catálogo de referencia (solo nombres): ${params.catalogIndex}`,
  ].join('\n');
}

function parseJsonResponse(rawText: string): RawVoiceCommandPayload {
  const cleaned = String(rawText || '')
    .replace(/^```json\s*/i, '')
    .replace(/^```\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();
  const parsed = JSON.parse(cleaned) as Record<string, unknown>;
  // Defensa adicional: eliminar cualquier campo de precio/costo/total si el LLM intentara emitirlo
  const sanitizedItems = Array.isArray(parsed.items)
    ? parsed.items.map((item: any) => ({
        rawName: String(item?.rawName || ''),
        quantity: Number(item?.quantity || 0),
        rawUnit: item?.rawUnit ? String(item.rawUnit) : undefined,
        motivo: item?.motivo ? String(item.motivo) : undefined,
        responsable: item?.responsable ? String(item.responsable) : undefined,
      }))
    : [];

  return {
    intent: String(parsed.intent || 'IGNORE_CHATTER') as RawVoiceCommandPayload['intent'],
    targetTab: parsed.targetTab ? String(parsed.targetTab) : null,
    items: sanitizedItems,
    count: parsed.count !== undefined ? Number(parsed.count) : undefined,
    correctionTarget: parsed.correctionTarget ? String(parsed.correctionTarget) : undefined,
    correctionQuantity:
      parsed.correctionQuantity !== undefined ? Number(parsed.correctionQuantity) : undefined,
    correctionUnit: parsed.correctionUnit ? String(parsed.correctionUnit) : undefined,
    rawTranscript: parsed.rawTranscript ? String(parsed.rawTranscript) : undefined,
  };
}

function isRateLimitError(err: unknown): boolean {
  const msg = String((err as any)?.message || err || '').toLowerCase();
  const status = Number((err as any)?.status || 0);
  return status === 429 || msg.includes('429') || msg.includes('quota') || msg.includes('resource_exhausted');
}

export async function POST(request: Request) {
  try {
    const body = await request.json().catch(() => ({}));
    const transcript = typeof body?.transcript === 'string' ? body.transcript.trim() : '';
    const rawAudioBase64 = typeof body?.audioBase64 === 'string' ? body.audioBase64.trim() : '';
    const hasAudio = rawAudioBase64.length > 0;
    const mimeType = normalizeAudioMimeType(body?.mimeType);

    if (!transcript && !hasAudio) {
      return NextResponse.json(
        {
          error: 'MISSING_AUDIO_OR_TRANSCRIPT',
          ttsMessage: 'No recibí audio ni texto para procesar.',
        },
        { status: 400 }
      );
    }

    const activeTab: CosteoVoiceTabKey =
      resolveVoiceTabAlias(body?.activeTab) || 'COCINA_APERTURA';
    const fecha =
      typeof body?.fecha === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(body.fecha)
        ? body.fecha
        : new Date().toISOString().slice(0, 10);
    const recentEntries: VoiceRecentEntry[] = Array.isArray(body?.recentEntries)
      ? body.recentEntries.slice(0, 10)
      : [];
    const preciosVigentes =
      body?.preciosVigentes && typeof body.preciosVigentes === 'object'
        ? body.preciosVigentes
        : undefined;
    const tabCount = typeof body?.tabCount === 'number' ? body.tabCount : undefined;
    const tabTotal = typeof body?.tabTotal === 'number' ? body.tabTotal : undefined;

    const catalog = await getVoiceCatalog(activeTab === 'CONSUMOS');
    const resolutionContext = {
      activeTab,
      fecha,
      catalog,
      preciosVigentes,
      recentEntries,
      tabCount,
      tabTotal,
    };

    // Fast-path 0 tokens cuando llega texto puro
    if (!hasAudio && transcript) {
      const fastResult = tryResolveLocalFastVoiceCommand(transcript, resolutionContext);
      if (fastResult) {
        return NextResponse.json({
          ok: true,
          rawTranscript: transcript,
          result: fastResult,
        });
      }
    }

    const apiKey = process.env.GEMINI_API_KEY;
    if (!apiKey) {
      return NextResponse.json(
        {
          error: 'VOICE_NOT_CONFIGURED',
          ttsMessage: 'Asistente de voz no configurado en el servidor.',
        },
        { status: 503 }
      );
    }

    const genAI = new GoogleGenerativeAI(apiKey);
    const model = genAI.getGenerativeModel({
      model: GEMINI_MODEL,
      generationConfig: {
        temperature: 0.1,
        maxOutputTokens: 450,
        responseMimeType: 'application/json',
      },
    });

    const systemPrompt = buildSystemPrompt({
      activeTab,
      catalogIndex: buildCompactCatalogIndex(catalog),
      recentEntries,
    });

    const contents: Array<string | { inlineData: { data: string; mimeType: string } }> = [
      systemPrompt,
      hasAudio
        ? 'Analiza este audio de cocina y responde solo el JSON.'
        : `Analiza esta frase dictada y responde solo el JSON: "${transcript}"`,
    ];

    if (hasAudio) {
      contents.push({
        inlineData: {
          data: stripDataUrlPrefix(rawAudioBase64),
          mimeType,
        },
      });
    }

    const aiResponse = await model.generateContent(contents);
    const rawText = aiResponse.response.text();
    const parsedPayload = parseJsonResponse(rawText);
    const result = resolveVoiceCommandResult(parsedPayload, resolutionContext);

    return NextResponse.json({
      ok: true,
      rawTranscript: parsedPayload.rawTranscript || transcript || '',
      result,
    });
  } catch (err: unknown) {
    if (isRateLimitError(err)) {
      return NextResponse.json(
        {
          error: 'VOICE_RATE_LIMIT',
          ttsMessage: 'Límite de voz temporal, espera unos segundos.',
        },
        { status: 429 }
      );
    }
    console.error('Error in POST /api/costeo-diario/voz:', err);
    return NextResponse.json(
      {
        error: 'VOICE_PROCESSING_ERROR',
        ttsMessage: 'No pude procesar el comando de voz.',
      },
      { status: 500 }
    );
  }
}

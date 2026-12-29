import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  COSTEO_VOICE_TAB_META,
  extractExactHoraFromObservaciones,
  formatBogotaExactTime,
  resolveRegistroHoraLabel,
  resolveVoiceCommandResult,
  resolveVoiceTabAlias,
  tryResolveLocalFastVoiceCommand,
  type CosteoVoiceTabKey,
  type VoiceCatalogCandidate,
  type VoiceRecentEntry,
} from '@/lib/costeoVoiceEngine';
import { applyOptimisticBatchInsert, type CosteoSheetLike } from '@/lib/costeoOptimisticEngine';

const mockGenerateContent = vi.fn();
const mockGetGenerativeModel = vi.fn(() => ({
  generateContent: mockGenerateContent,
}));

vi.mock('@google/generative-ai', () => ({
  GoogleGenerativeAI: vi.fn().mockImplementation(() => ({
    getGenerativeModel: mockGetGenerativeModel,
  })),
}));

const sampleCatalogRows = [
  {
    id: 'cat-punta',
    codigo: 'CAR-001',
    nombre: 'Punta de anca res',
    nombre_normalizado: 'punta de anca res',
    categoria: 'Carnes y Proteínas',
    unidad_medida: 'Kg',
    es_carne: true,
    peso_estandar_porcion_kg: 0.35,
    costo_unitario_kg: 38000,
    activo: true,
  },
  {
    id: 'cat-tomate',
    codigo: 'VER-001',
    nombre: 'Tomate chonto',
    nombre_normalizado: 'tomate chonto',
    categoria: 'Verduras e Insumos',
    unidad_medida: 'Kg',
    es_carne: false,
    peso_estandar_porcion_kg: 0,
    costo_unitario_kg: 4500,
    activo: true,
  },
  {
    id: 'cat-huevos',
    codigo: 'GRA-001',
    nombre: 'Huevos frescos AA',
    nombre_normalizado: 'huevos frescos aa',
    categoria: 'Granos y Abarrotes',
    unidad_medida: 'Und',
    es_carne: false,
    peso_estandar_porcion_kg: 0,
    costo_unitario_kg: 550,
    activo: true,
  },
];

vi.mock('@/lib/supabase', () => ({
  supabase: {
    from: vi.fn((table: string) => {
      if (table === 'catalogo_insumos') {
        return {
          select: vi.fn(() => ({
            eq: vi.fn(async () => ({ data: sampleCatalogRows, error: null })),
          })),
        };
      }
      return {
        select: vi.fn(() => ({
          eq: vi.fn(async () => ({ data: [], error: null })),
        })),
      };
    }),
  },
}));

describe('WP-COSTEO-VOZ-01 — costeoVoiceEngine', () => {
  const fixedNow = new Date('2026-12-29T19:07:39.000Z'); // 14:07:39 America/Bogota (UTC-5)
  const catalog: VoiceCatalogCandidate[] = [
    ...sampleCatalogRows,
    {
      id: 'plato-bandeja',
      nombre: 'Bandeja Paisa',
      categoria: 'Consumido de Productos para la Venta',
      unidad_medida: 'Und',
      costo_unitario_kg: 32000,
      esPlatoVenta: true,
      activo: true,
    },
  ];
  const recentEntries: VoiceRecentEntry[] = [
    {
      id: 'reg-3',
      nombre: 'Punta de anca res',
      cantidad: 3.5,
      unidad: 'Kg',
      total: 133000,
      hora: '14:05:12',
      tab: 'COCINA_APERTURA',
      insumoId: 'cat-punta',
    },
    {
      id: 'reg-2',
      nombre: 'Tomate chonto',
      cantidad: 4,
      unidad: 'Kg',
      total: 18000,
      hora: '14:04:01',
      tab: 'COCINA_APERTURA',
      insumoId: 'cat-tomate',
    },
    {
      id: 'reg-1',
      nombre: 'Huevos frescos AA',
      cantidad: 30,
      unidad: 'Und',
      total: 16500,
      hora: '14:02:10',
      tab: 'COCINA_APERTURA',
      insumoId: 'cat-huevos',
    },
  ];

  const baseCtx = {
    activeTab: 'COCINA_APERTURA' as CosteoVoiceTabKey,
    fecha: '2026-12-29',
    catalog,
    recentEntries,
    now: fixedNow,
  };

  it('formatea hora exacta HH:mm:ss en America/Bogota independientemente de UTC', () => {
    expect(formatBogotaExactTime(fixedNow)).toBe('14:07:39');
    expect(formatBogotaExactTime('2026-12-29T05:00:05.000Z')).toBe('00:00:05');
    expect(extractExactHoraFromObservaciones('(10 Porc) · [VOZ 14:07:39]')).toBe('14:07:39');
    expect(resolveRegistroHoraLabel('[VOZ 09:15:22]', '2026-12-29T19:07:39.000Z')).toBe('09:15:22');
    expect(resolveRegistroHoraLabel('sin sello', '2026-12-29T19:07:39.000Z')).toBe('14:07:39');
  });

  it('resuelve los 7 alias canónicos de pestañas', () => {
    const cases: Array<[string, CosteoVoiceTabKey]> = [
      ['apertura', 'COCINA_APERTURA'],
      ['traslados', 'TRASLADOS'],
      ['devoluciones', 'DEVOLUCIONES'],
      ['cierre de cocina', 'COCINA_CIERRE'],
      ['consumos', 'CONSUMOS'],
      ['mermas', 'MERMAS'],
      ['cierre de bodega', 'BODEGA'],
    ];
    for (const [spoken, expected] of cases) {
      expect(resolveVoiceTabAlias(spoken)).toBe(expected);
      expect(COSTEO_VOICE_TAB_META[expected].sqlTipo).toBeTruthy();
    }
  });

  it('ADD_ITEMS convierte porciones/libras/panales y usa precios oficiales', () => {
    const res = resolveVoiceCommandResult(
      {
        intent: 'ADD_ITEMS',
        items: [
          { rawName: 'punta de anca', quantity: 10, rawUnit: 'porciones' },
          { rawName: 'tomate chonto', quantity: 5, rawUnit: 'libras' },
          { rawName: 'huevos', quantity: 2, rawUnit: 'panales' },
        ],
      },
      baseCtx
    );

    expect(res.shouldSave).toBe(true);
    expect(res.items).toHaveLength(3);
    expect(res.items[0]).toMatchObject({
      insumoId: 'cat-punta',
      baseQty: 3.5,
      baseUnit: 'Kg',
      unitPrice: 38000,
      total: 133000,
      horaExacta: '14:07:39',
    });
    expect(res.items[0].observaciones).toContain('[VOZ 14:07:39]');
    expect(res.items[1]).toMatchObject({
      insumoId: 'cat-tomate',
      baseQty: 2.5,
      baseUnit: 'Kg',
      unitPrice: 4500,
      total: 11250,
    });
    expect(res.items[2]).toMatchObject({
      insumoId: 'cat-huevos',
      baseQty: 60,
      baseUnit: 'Und',
      unitPrice: 550,
      total: 33000,
    });
  });

  it('marca como unresolved insumos fuera de catálogo oficial y no los guarda', () => {
    const res = resolveVoiceCommandResult(
      {
        intent: 'ADD_ITEMS',
        items: [{ rawName: 'caviar beluga importado', quantity: 2, rawUnit: 'kilos' }],
      },
      baseCtx
    );
    expect(res.shouldSave).toBe(false);
    expect(res.items).toHaveLength(0);
    expect(res.unresolvedItems).toHaveLength(1);
    expect(res.ttsMessage).toContain('No encontré');
  });

  it('cubre los 8 intents incluyendo SWITCH_TAB, WHERE_AM_I, READ_LAST, UNDO_LAST, CORRECT_ITEM, PAUSE e IGNORE_CHATTER', () => {
    const sw = tryResolveLocalFastVoiceCommand('Oye Eliana pásate a mermas', baseCtx);
    expect(sw?.intent).toBe('SWITCH_TAB');
    expect(sw?.targetTab).toBe('MERMAS');
    expect(sw?.usedFastPath).toBe(true);

    const where = tryResolveLocalFastVoiceCommand('en qué pestaña estoy', baseCtx);
    expect(where?.intent).toBe('WHERE_AM_I');
    expect(where?.whereAmISummary?.tab).toBe('COCINA_APERTURA');

    const readOne = tryResolveLocalFastVoiceCommand('lee el último', baseCtx);
    expect(readOne?.intent).toBe('READ_LAST');
    expect(readOne?.readEntries).toHaveLength(1);

    const readTwo = tryResolveLocalFastVoiceCommand('léeme los últimos dos', baseCtx);
    expect(readTwo?.intent).toBe('READ_LAST');
    expect(readTwo?.readEntries).toHaveLength(2);

    const undo = tryResolveLocalFastVoiceCommand('borra el último', baseCtx);
    expect(undo?.intent).toBe('UNDO_LAST');
    expect(undo?.undoRegistroIds).toEqual(['reg-3']);

    const correct = resolveVoiceCommandResult(
      {
        intent: 'CORRECT_ITEM',
        correctionTarget: 'punta de anca',
        correctionQuantity: 12,
        correctionUnit: 'porciones',
      },
      baseCtx
    );
    expect(correct.intent).toBe('CORRECT_ITEM');
    expect(correct.correction?.targetRegistroId).toBe('reg-3');
    expect(correct.correction?.newBaseQty).toBe(4.2);
    expect(correct.correction?.newTotal).toBe(159600);

    const pause = tryResolveLocalFastVoiceCommand('pausa', baseCtx);
    expect(pause?.intent).toBe('PAUSE');

    const chatter = tryResolveLocalFastVoiceCommand('pásame el cuchillo ya voy', baseCtx);
    expect(chatter?.intent).toBe('IGNORE_CHATTER');
    expect(chatter?.shouldSave).toBe(false);
    expect(chatter?.ttsMessage).toBeNull();
  });

  it('costeoOptimisticEngine sella horaExacta HH:mm:ss', () => {
    const sheets: CosteoSheetLike[] = [];
    const next = applyOptimisticBatchInsert(sheets, {
      dateStr: '2026-12-29',
      uiTipo: 'INVENTARIO_INICIAL_COCINA',
      tempIds: ['tmp-1'],
      entries: [
        {
          draftId: 'd-1',
          insumoId: 'cat-punta',
          insumoNombre: 'Punta de anca res',
          categoria: 'Carnes y Proteínas',
          eqId: 'porcion',
          eqShortLabel: 'Porc (350g)',
          qtyInput: 2,
          baseQty: 0.7,
          baseUnit: 'Kg',
          unitPrice: 38000,
          total: 26600,
          horaExacta: '14:07:39',
        },
      ],
    });
    expect(next[0].categories[0].items[0].registros?.[0].hora).toBe('14:07:39');
  });
});

describe('WP-COSTEO-VOZ-01 — POST /api/costeo-diario/voz', () => {
  const originalKey = process.env.GEMINI_API_KEY;

  beforeEach(() => {
    process.env.GEMINI_API_KEY = 'test-key';
    mockGenerateContent.mockReset();
    mockGetGenerativeModel.mockClear();
  });

  afterEach(() => {
    process.env.GEMINI_API_KEY = originalKey;
  });

  it('retorna 400 si no llega ni transcript ni audioBase64', async () => {
    const { POST } = await import('@/app/api/costeo-diario/voz/route');
    const req = new Request('http://localhost/api/costeo-diario/voz', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ activeTab: 'COCINA_APERTURA' }),
    });
    const res = await POST(req);
    expect(res.status).toBe(400);
    const data = await res.json();
    expect(data.error).toBe('MISSING_AUDIO_OR_TRANSCRIPT');
  });

  it('usa gemini-2.5-flash-lite con responseMimeType application/json e ignora precios del LLM', async () => {
    mockGenerateContent.mockResolvedValueOnce({
      response: {
        text: () =>
          JSON.stringify({
            intent: 'ADD_ITEMS',
            items: [
              {
                rawName: 'punta de anca',
                quantity: 10,
                rawUnit: 'porciones',
                unitPrice: 999999,
                total: 9999999,
              },
            ],
          }),
      },
    });

    const { POST } = await import('@/app/api/costeo-diario/voz/route');
    const req = new Request('http://localhost/api/costeo-diario/voz', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        transcript: 'anota diez porciones de punta de anca',
        activeTab: 'COCINA_APERTURA',
        fecha: '2026-12-29',
      }),
    });
    const res = await POST(req);
    expect(res.status).toBe(200);
    expect(mockGetGenerativeModel).toHaveBeenCalledWith(
      expect.objectContaining({
        model: 'gemini-2.5-flash-lite',
        generationConfig: expect.objectContaining({
          responseMimeType: 'application/json',
        }),
      })
    );
    const data = await res.json();
    expect(data.ok).toBe(true);
    expect(data.result.items[0].unitPrice).toBe(38000);
    expect(data.result.items[0].total).toBe(133000);
  });

  it('soporta fallback audioBase64 + mimeType como inlineData directo a Gemini', async () => {
    mockGenerateContent.mockResolvedValueOnce({
      response: {
        text: () =>
          JSON.stringify({
            intent: 'ADD_ITEMS',
            rawTranscript: 'cuatro kilos de tomate chonto',
            items: [{ rawName: 'tomate chonto', quantity: 4, rawUnit: 'kilos' }],
          }),
      },
    });

    const { POST } = await import('@/app/api/costeo-diario/voz/route');
    const req = new Request('http://localhost/api/costeo-diario/voz', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        audioBase64: 'data:audio/webm;codecs=opus;base64,AAAA',
        mimeType: 'audio/webm;codecs=opus',
        activeTab: 'COCINA_APERTURA',
        fecha: '2026-12-29',
      }),
    });
    const res = await POST(req);
    expect(res.status).toBe(200);
    const callArgs = mockGenerateContent.mock.calls[0][0];
    expect(callArgs[2]).toEqual({
      inlineData: { data: 'AAAA', mimeType: 'audio/webm' },
    });
    const data = await res.json();
    expect(data.rawTranscript).toBe('cuatro kilos de tomate chonto');
    expect(data.result.items[0].total).toBe(18000);
  });

  it('maneja errores 429 con VOICE_RATE_LIMIT', async () => {
    mockGenerateContent.mockRejectedValueOnce(Object.assign(new Error('429 quota exceeded'), { status: 429 }));

    const { POST } = await import('@/app/api/costeo-diario/voz/route');
    const req = new Request('http://localhost/api/costeo-diario/voz', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        transcript: 'dos kilos de tomate chonto',
        activeTab: 'TRASLADOS',
      }),
    });
    const res = await POST(req);
    expect(res.status).toBe(429);
    const data = await res.json();
    expect(data.error).toBe('VOICE_RATE_LIMIT');
  });
});

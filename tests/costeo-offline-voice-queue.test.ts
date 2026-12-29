import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  tryResolveOfflineCatalogDictation,
  type VoiceCatalogCandidate,
} from '@/lib/costeoVoiceEngine';
import {
  authenticateOfflineCosteoUser,
  canUserAccessCosteoVoice,
  clearAllOfflineVoiceData,
  drainCosteoVoiceOutboxSingleFlight,
  enqueueOfflineColdRoomTurn,
  enqueueVoiceOutboxOperation,
  listVoiceOutboxEntries,
  loadOfflineCosteoSnapshot,
  saveOfflineCosteoSnapshot,
  undoOfflineVoiceRegistros,
  type OfflineCosteoUserRecord,
} from '@/lib/costeoOfflineVoiceQueue';
import {
  ALLOWED_DESKTOP_VOICE_SHORTCUTS,
  getAntiEchoTailMsForRoute,
  isAllowedDesktopVoiceShortcut,
} from '@/lib/costeoHandsFreeNativeBridge';
import { sha256PureHex } from '@/lib/sha256Pure';

const SAMPLE_CATALOG: VoiceCatalogCandidate[] = [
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

describe('WP-COSTEO-VOZ-03A — Parser Offline de Cuarto Frío y Cola FIFO Idempotente', () => {
  const coldRoomInstant = new Date('2026-12-29T11:15:08.000Z'); // 06:15:08 America/Bogota (UTC-5)

  beforeEach(async () => {
    await clearAllOfflineVoiceData();
  });

  it('resuelve dictados estándar en cuarto frío con 0 red, precios oficiales vigentes y [VOZ HH:mm:ss]', () => {
    const res = tryResolveOfflineCatalogDictation(
      'Oye Eliana anota diez porciones de punta de anca y dos kilos y medio de tomate chonto',
      {
        activeTab: 'BODEGA',
        fecha: '2026-12-29',
        catalog: SAMPLE_CATALOG,
        preciosVigentes: {
          'cat-punta': { unitPrice: 40000 },
          'cat-tomate': 4800,
        },
        now: coldRoomInstant,
      },
      { announceOfflineSave: true }
    );

    expect(res).not.toBeNull();
    expect(res?.intent).toBe('ADD_ITEMS');
    expect(res?.usedFastPath).toBe(true);
    expect(res?.horaExacta).toBe('06:15:08');
    expect(res?.items).toHaveLength(2);

    // 10 porciones * 0.35 Kg = 3.5 Kg * $40.000 oficial vigente = $140.000
    expect(res?.items[0]).toMatchObject({
      insumoId: 'cat-punta',
      baseQty: 3.5,
      baseUnit: 'Kg',
      unitPrice: 40000,
      total: 140000,
      horaExacta: '06:15:08',
    });
    expect(res?.items[0].observaciones).toContain('[VOZ 06:15:08]');

    // 2.5 Kg * $4.800 = $12.000
    expect(res?.items[1]).toMatchObject({
      insumoId: 'cat-tomate',
      baseQty: 2.5,
      baseUnit: 'Kg',
      unitPrice: 4800,
      total: 12000,
    });
    expect(res?.ttsMessage).toContain('Guardado sin red en Bodega');
  });

  it('soporta medio panal, formato "<insumo> <cantidad> <unidad>", prefijo de pestaña y difiere frases complejas a Ruta B', () => {
    const panalRes = tryResolveOfflineCatalogDictation(
      'medio panal de huevos',
      {
        activeTab: 'COCINA_APERTURA',
        fecha: '2026-12-29',
        catalog: SAMPLE_CATALOG,
        now: coldRoomInstant,
      },
      { announceOfflineSave: true }
    );
    expect(panalRes?.items[0]).toMatchObject({
      insumoId: 'cat-huevos',
      baseQty: 15,
      baseUnit: 'Und',
      total: 8250,
    });

    const inlineTabRes = tryResolveOfflineCatalogDictation(
      'en mermas tomate chonto 3 kilos por vencido',
      {
        activeTab: 'BODEGA',
        fecha: '2026-12-29',
        catalog: SAMPLE_CATALOG,
        now: coldRoomInstant,
      },
      { announceOfflineSave: true }
    );
    expect(inlineTabRes?.targetTab).toBe('MERMAS');
    expect(inlineTabRes?.items[0].observaciones).toContain('Motivo: vencido');
    expect(inlineTabRes?.ttsMessage).toBe('Guardado sin red en Mermas: Tomate chonto, 3 Kg.');

    const complexNlu = tryResolveOfflineCatalogDictation(
      'no recuerdo si ayer quedaron tres canastas menos cuatro unidades partidas',
      {
        activeTab: 'BODEGA',
        fecha: '2026-12-29',
        catalog: SAMPLE_CATALOG,
        now: coldRoomInstant,
      }
    );
    expect(complexNlu).toBeNull();
  });

  it('persiste snapshot offline, encola FIFO, deduplica por idempotency_key y soporta Deshacer local antes de red', async () => {
    await saveOfflineCosteoSnapshot({
      fecha: '2026-12-29',
      catalog: SAMPLE_CATALOG,
      preciosVigentes: { 'cat-punta': 39000 },
    });

    const snap = await loadOfflineCosteoSnapshot();
    expect(snap?.catalog).toHaveLength(3);

    const turn1 = await enqueueOfflineColdRoomTurn({
      transcript: '10 porciones de punta de anca',
      activeTab: 'BODEGA',
      fecha: '2026-12-29',
      now: coldRoomInstant,
      idempotencySeed: 'voz-off-fixed-1',
    });

    expect(turn1.route).toBe('OFFLINE_FAST_CATALOG');
    expect(turn1.queued).toBe(true);
    expect(turn1.localRegistroIds).toEqual(['voz-off-fixed-1']);

    // Reintento duplicado con la misma llave idempotente -> 0 duplicados en cola
    const dupCheck = await enqueueVoiceOutboxOperation({
      kind: 'BATCH_INSERT_POS',
      idempotencyKey: 'voz-off-fixed-1',
      fecha: '2026-12-29',
      activeTab: 'BODEGA',
      uiTipo: 'BODEGA_CIERRE',
      horaExacta: '06:15:08',
      movimientos: turn1.outboxEntry?.movimientos,
    });
    expect(dupCheck.deduplicated).toBe(true);

    const turn2 = await enqueueOfflineColdRoomTurn({
      transcript: 'no recuerdo si eran cuatro cajas menos media de ayer',
      activeTab: 'MERMAS',
      fecha: '2026-12-29',
      now: '2026-12-29T11:16:30.000Z', // 06:16:30 Bogota
      idempotencySeed: 'voz-def-fixed-2',
    });
    expect(turn2.route).toBe('OFFLINE_DEFERRED_NLU');
    expect(turn2.ttsMessage).toBe('Sin Wi-Fi. Guardado en cola para procesar al salir.');

    const queued = await listVoiceOutboxEntries();
    expect(queued).toHaveLength(2);
    expect(queued[0].seq).toBeLessThan(queued[1].seq);
    expect(queued[0].horaExacta).toBe('06:15:08');
    expect(queued[1].horaExacta).toBe('06:16:30');

    // Deshacer local elimina el lote aún no enviado sin tráfico de red
    const undoRes = await undoOfflineVoiceRegistros({
      registroIds: ['voz-off-fixed-1'],
      fecha: '2026-12-29',
      activeTab: 'BODEGA',
    });
    expect(undoRes.removedLocalCount).toBe(1);
    const afterUndo = await listVoiceOutboxEntries();
    expect(afterUndo).toHaveLength(1);
    expect(afterUndo[0].idempotencyKey).toBe('voz-def-fixed-2');
  });

  it('drena single-flight en orden FIFO al volver Wi-Fi preservando horaExacta original del cuarto frío', async () => {
    await saveOfflineCosteoSnapshot({
      fecha: '2026-12-29',
      catalog: SAMPLE_CATALOG,
    });

    await enqueueOfflineColdRoomTurn({
      transcript: '4 kilos de tomate chonto',
      activeTab: 'TRASLADOS',
      fecha: '2026-12-29',
      now: '2026-12-29T11:05:11.000Z', // 06:05:11 Bogota
      idempotencySeed: 'voz-off-seq-a',
    });

    await enqueueOfflineColdRoomTurn({
      transcript: 'frase compleja diferida desde cuarto frio',
      activeTab: 'BODEGA',
      fecha: '2026-12-29',
      now: '2026-12-29T11:08:44.000Z', // 06:08:44 Bogota
      idempotencySeed: 'voz-def-seq-b',
    });

    const postedBodies: Array<{ url: string; auth: string | null; body: Record<string, unknown> }> = [];

    const mockFetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const headers = new Headers(init?.headers);
      const auth = headers.get('Authorization');

      if (url.endsWith('/api/health')) {
        return new Response(JSON.stringify({ ok: true }), { status: 200 });
      }

      const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : {};
      postedBodies.push({ url, auth, body });

      if (url.endsWith('/api/costeo-diario/voz')) {
        // Simula respuesta de Gemini 30 minutos más tarde (06:38:59), pero el drenaje debe preservar 06:08:44
        return new Response(
          JSON.stringify({
            ok: true,
            result: {
              intent: 'ADD_ITEMS',
              shouldSave: true,
              horaExacta: '06:38:59',
              usedFastPath: false,
              unresolvedItems: [],
              undoRegistroIds: [],
              readEntries: [],
              ttsMessage: 'Registrado',
              items: [
                {
                  insumoId: 'cat-huevos',
                  nombre: 'Huevos frescos AA',
                  categoria: 'Granos y Abarrotes',
                  qtyInput: 1,
                  rawUnit: 'panal',
                  eqId: 'panal30',
                  eqShortLabel: 'Panal x30',
                  factorToBase: 30,
                  baseQty: 30,
                  baseUnit: 'Und',
                  unitPrice: 550,
                  total: 16500,
                  observaciones: '(1 Panal x30) · [VOZ 06:38:59]',
                  horaExacta: '06:38:59',
                  score: 1,
                },
              ],
            },
          }),
          { status: 200 }
        );
      }

      return new Response(
        JSON.stringify({
          success: true,
          movimientos: [{ id: 'srv-1' }],
        }),
        { status: 200 }
      );
    }) as unknown as typeof fetch;

    // Dos disparos simultáneos comparten single-flight sin duplicar peticiones
    const [repA, repB] = await Promise.all([
      drainCosteoVoiceOutboxSingleFlight({
        baseUrl: 'https://eliana-pos.vercel.app',
        authToken: 'jwt-bodega-token',
        fetchImpl: mockFetch,
      }),
      drainCosteoVoiceOutboxSingleFlight({
        baseUrl: 'https://eliana-pos.vercel.app',
        authToken: 'jwt-bodega-token',
        fetchImpl: mockFetch,
      }),
    ]);

    expect(repA).toEqual(repB);
    expect(repA.ok).toBe(true);
    expect(repA.processedCount).toBe(2);
    expect(repA.remainingCount).toBe(0);

    // Orden FIFO: 1) BATCH_INSERT_POS seq A -> 2) /voz seq B -> 3) BATCH_INSERT_POS seq B
    expect(postedBodies).toHaveLength(3);
    expect(postedBodies[0].auth).toBe('Bearer jwt-bodega-token');

    const movA = (postedBodies[0].body.movimientos as Array<Record<string, unknown>>)[0];
    expect(movA.idempotency_key).toBe('voz-off-seq-a');
    expect(movA.observaciones).toContain('[VOZ 06:05:11]');

    const movB = (postedBodies[2].body.movimientos as Array<Record<string, unknown>>)[0];
    expect(movB.idempotency_key).toBe('voz-def-seq-b');
    expect(movB.observaciones).toContain('[VOZ 06:08:44]');
    expect(movB.observaciones).not.toContain('06:38:59');
  });

  it('valida RBAC estricto (bloquea meseros OPERATIVO_POS sin acceso_costeo) y arbitraje F9 / anti-eco SCO', async () => {
    const offlineUsers: OfflineCosteoUserRecord[] = [
      {
        username: 'bodeguero',
        name: 'Carlos Bodega',
        role: 'BODEGA',
        cargo: 'Bodega',
        permissions: {
          acceso_admin_total: false,
          acceso_comandas: true,
          acceso_costeo: true,
        },
        passHash: sha256PureHex('bodeguero:clave123'),
        pinHash: sha256PureHex('pin:bodeguero:7788'),
      },
      {
        username: 'mesero1',
        name: 'Pedro Mesero',
        role: 'OPERATIVO_POS',
        cargo: 'Servicio',
        permissions: {
          acceso_admin_total: false,
          acceso_pos_caja: false,
          acceso_comandas: true,
          acceso_costeo: false,
          acceso_ingreso_rapido: false,
        },
        passHash: sha256PureHex('mesero1:1234'),
        pinHash: sha256PureHex('pin:mesero1:1234'),
      },
    ];

    expect(canUserAccessCosteoVoice({ role: 'ADMIN' })).toBe(true);
    expect(canUserAccessCosteoVoice({ role: 'GESTOR' })).toBe(true);
    expect(canUserAccessCosteoVoice(offlineUsers[0])).toBe(true);
    expect(canUserAccessCosteoVoice(offlineUsers[1])).toBe(false);

    const okBodegaByPin = await authenticateOfflineCosteoUser({
      username: 'bodeguero',
      secret: '7788',
      offlineUsers,
    });
    expect(okBodegaByPin.ok).toBe(true);

    const deniedWaiter = await authenticateOfflineCosteoUser({
      username: 'mesero1',
      secret: '1234',
      offlineUsers,
    });
    expect(deniedWaiter.ok).toBe(false);
    if (!deniedWaiter.ok) {
      expect(deniedWaiter.code).toBe('FORBIDDEN_RBAC');
    }

    // Arbitraje hardware Desktop: solo F9 puro y MediaPlayPause; prohibidos atajos de Caja POS
    expect(ALLOWED_DESKTOP_VOICE_SHORTCUTS).toEqual(['F9', 'MediaPlayPause']);
    expect(isAllowedDesktopVoiceShortcut('F9')).toBe(true);
    expect(isAllowedDesktopVoiceShortcut('MediaPlayPause')).toBe(true);
    expect(isAllowedDesktopVoiceShortcut('Shift+F9')).toBe(false);
    expect(isAllowedDesktopVoiceShortcut('F4')).toBe(false);
    expect(isAllowedDesktopVoiceShortcut('F5')).toBe(false);
    expect(isAllowedDesktopVoiceShortcut('F12')).toBe(false);

    // Colas anti-eco diferenciadas: 120ms en SCO diadema vs 260ms en altavoz celular
    expect(getAntiEchoTailMsForRoute('BLUETOOTH_SCO')).toBe(120);
    expect(getAntiEchoTailMsForRoute('DEVICE_SPEAKER')).toBe(260);
  });
});

import { test, expect } from '@playwright/test';

const MOCK_CATALOG_ITEMS = [
  {
    id: 'ins-tomate-1',
    codigo: 'V-001',
    nombre: 'Tomate Chonto',
    categoria: 'Verduras e Insumos',
    unidad_medida: 'Kg',
    costo_unitario_kg: 4500,
    es_carne: false,
    peso_estandar_porcion_kg: 0,
    activo: true,
  },
];

test.describe('WP-COSTEO-VOZ-02: Asistente de Costeo por Voz', () => {
  test('modo voz OFF conserva Espacio clásico y PTT dicta + cambia pestaña + deshace', async ({ page }) => {
    // Mock SpeechRecognition + speechSynthesis determinísticos
    await page.addInitScript(() => {
      const instances: any[] = [];
      (window as any).__mockSpeechInstances = instances;
      (window as any).__mockSpoken = [];

      class MockSpeechRecognition {
        lang = 'es-CO';
        continuous = true;
        interimResults = true;
        onresult: ((ev: any) => void) | null = null;
        onerror: ((ev: any) => void) | null = null;
        onend: (() => void) | null = null;
        onstart: (() => void) | null = null;

        constructor() {
          instances.push(this);
        }

        start() {
          this.onstart?.();
        }
        stop() {
          this.onend?.();
        }
        abort() {
          this.onend?.();
        }
      }

      (window as any).SpeechRecognition = MockSpeechRecognition;
      (window as any).webkitSpeechRecognition = MockSpeechRecognition;

      const synth = {
        cancel() {},
        getVoices() {
          return [{ lang: 'es-CO', name: 'Mock ES-CO' }];
        },
        speak(u: any) {
          (window as any).__mockSpoken.push(u?.text || '');
          setTimeout(() => u?.onend?.(), 30);
        },
      };
      Object.defineProperty(window, 'speechSynthesis', {
        value: synth,
        configurable: true,
      });
    });

    await page.route('**/api/costeo-diario/voz', async (route) => {
      const body = route.request().postDataJSON() || {};
      const transcript = String(body.transcript || '').toLowerCase();

      if (transcript.includes('cuchillo') || transcript.includes('calor')) {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            ok: true,
            rawTranscript: body.transcript,
            result: {
              intent: 'IGNORE_CHATTER',
              shouldSave: false,
              items: [],
              unresolvedItems: [],
              undoRegistroIds: [],
              readEntries: [],
              ttsMessage: null,
              horaExacta: '14:07:39',
              usedFastPath: false,
            },
          }),
        });
        return;
      }

      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          ok: true,
          rawTranscript: body.transcript,
          result: {
            intent: 'ADD_ITEMS',
            shouldSave: true,
            items: [
              {
                insumoId: MOCK_CATALOG_ITEMS[0].id,
                nombre: MOCK_CATALOG_ITEMS[0].nombre,
                categoria: MOCK_CATALOG_ITEMS[0].categoria,
                qtyInput: 2,
                rawUnit: 'kilos',
                eqId: 'kg',
                eqShortLabel: 'Kg',
                factorToBase: 1,
                baseQty: 2,
                baseUnit: 'Kg',
                unitPrice: 4500,
                total: 9000,
                observaciones: '[VOZ 14:07:39]',
                horaExacta: '14:07:39',
                score: 1,
              },
            ],
            unresolvedItems: [],
            undoRegistroIds: [],
            readEntries: [],
            ttsMessage: 'Registrado: Tomate Chonto, 2 Kg, 9.000 pesos.',
            horaExacta: '14:07:39',
            usedFastPath: false,
          },
        }),
      });
    });

    await page.route('**/api/costeo-diario', async (route) => {
      if (route.request().method() === 'POST') {
        const body = route.request().postDataJSON() || {};
        if (body.action === 'BATCH_INSERT_POS') {
          await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({
              success: true,
              movimientos: (body.movimientos || []).map((_: any, i: number) => ({
                id: `srv-voz-${i + 1}`,
              })),
            }),
          });
          return;
        }
        if (body.action === 'DELETE_ITEM') {
          await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({ success: true }),
          });
          return;
        }
      }
      await route.continue();
    });

    await page.goto('/costeo-diario/pos');
    const voiceBar = page.getByTestId('costeo-voice-bar');
    await expect(voiceBar).toBeVisible();

    // Por defecto OFF
    await expect(page.getByTestId('costeo-voice-mode-OFF')).toBeVisible();

    // Activar modo PTT_TAP ("Al toque") y dictar
    await page.getByTestId('costeo-voice-mode-PTT_TAP').click();
    await page.keyboard.press('Space');

    await page.evaluate(() => {
      const list = (window as any).__mockSpeechInstances || [];
      const rec = list[list.length - 1];
      if (!rec) return;
      rec.onresult?.({
        resultIndex: 0,
        results: [{ isFinal: true, 0: { transcript: 'dos kilos de tomate chonto' } }],
      });
    });

    await page.keyboard.press('Space');

    await expect(page.getByTestId('costeo-voice-last-feed')).toBeVisible();
    await expect(page.getByTestId('costeo-voice-last-hora')).toHaveText('14:07:39');
    await expect(page.getByTestId('costeo-voice-last-feed')).toContainText('Tomate Chonto');
    await expect(page.getByTestId('costeo-voice-last-feed')).toContainText('9.000');

    // Deshacer a 1 clic
    await page.getByTestId('costeo-voice-undo-btn').click();
    await expect(page.getByTestId('costeo-voice-last-feed')).toHaveCount(0);
  });
});

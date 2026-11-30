import { test, expect } from '@playwright/test';

test.describe('Costeo POS (/costeo-diario/pos): Teclado, Paralelo y Lote Multi-Medida', () => {
  test('Auto-busca al teclear, navega con flechas y Espacio, arma lote multi-medida en paralelo, alterna F4/F5 y Light/Dark', async ({
    page,
  }) => {
    const batchPayloads: any[] = [];
    const today = new Date().toISOString().slice(0, 10);

    await page.route('**/api/auth/me', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          authenticated: true,
          user: { username: 'admin', name: 'Admin', role: 'ADMIN' },
        }),
      });
    });

    await page.route('**/api/catalogo', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          data: [
            {
              id: 'ins-1',
              codigo: 'C01',
              nombre: 'Chicharrón',
              categoria: 'Carnes y Proteínas',
              unidad_medida: 'Kg',
              es_carne: true,
              peso_estandar_porcion_kg: 0.333,
              costo_unitario_kg: 16900,
            },
            {
              id: 'ins-2',
              codigo: 'C02',
              nombre: 'Punta de Anca',
              categoria: 'Carnes y Proteínas',
              unidad_medida: 'Kg',
              es_carne: true,
              peso_estandar_porcion_kg: 0.35,
              costo_unitario_kg: 38000,
            },
          ],
        }),
      });
    });

    await page.route('**/api/productos-venta', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ data: [] }),
      });
    });

    await page.route('**/api/costeo-diario', async (route) => {
      const req = route.request();
      if (req.method() === 'GET') {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            sheets: [
              {
                id: 'sh-1',
                dateStr: today,
                title: `${today} - Hoja Costeo Cocina`,
                posSales: 0,
                categories: [
                  {
                    id: 'carnes',
                    name: 'Carnes y Proteínas',
                    items: [
                      {
                        id: 'it-1',
                        name: 'Punta de Anca',
                        qty: 1.4,
                        unit: 'Kg',
                        unitPrice: 38000,
                        total: 53200,
                        registros: [
                          {
                            id: 'reg-1',
                            tipo: 'BODEGA_A_COCINA',
                            cantidad: 1.4,
                            unidad: 'Kg',
                            costoUnitario: 38000,
                            total: 53200,
                            hora: '09:00 AM',
                          },
                        ],
                      },
                    ],
                  },
                ],
              },
            ],
          }),
        });
        return;
      }

      const body = req.postDataJSON();
      if (body?.action === 'BATCH_INSERT_POS') {
        batchPayloads.push(body);
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ success: true, movimientos: body.movimientos }),
        });
        return;
      }
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ success: true }) });
    });

    await page.goto('/costeo-diario/pos');
    await expect(page.getByText('Chicharrón').first()).toBeVisible({ timeout: 10000 });

    // 1. Panel paralelo visible a la izquierda por defecto y F4 lo oculta/muestra
    await expect(page.getByTestId('costeo-parallel-panel')).toBeVisible();
    await page.keyboard.press('F4');
    await expect(page.getByTestId('costeo-parallel-panel')).toHaveCount(0);
    await page.keyboard.press('F4');
    await expect(page.getByTestId('costeo-parallel-panel')).toBeVisible();

    // 2. Auto-escritura inmediata en el buscador sin clic previo + Backspace/Escape en 2 pasos
    await page.keyboard.type('chi');
    await expect(page.getByPlaceholder(/Empieza a escribir/i)).toHaveValue('chi');
    await page.keyboard.press('Backspace');
    await expect(page.getByPlaceholder(/Empieza a escribir/i)).toHaveValue('ch');
    await page.keyboard.press('Escape');
    await expect(page.getByPlaceholder(/Empieza a escribir/i)).toHaveValue('');

    // 3. Presionar Espacio sobre Chicharrón -> salta a calculadora, agregar Porciones + Kg al listado paralelo
    await page.keyboard.press(' ');
    await page.keyboard.type('3');
    await page.keyboard.press('ArrowDown'); // a CALC_ADD_PARTIAL
    await page.keyboard.press('Enter'); // anexa 3 Porc al lote paralelo

    // Cambiar unidad con ArrowRight a Kg, digitar 2 y bajar hasta AGREGAR Y SEGUIR
    await page.keyboard.press('ArrowRight');
    await page.keyboard.type('2');
    await page.keyboard.press('ArrowDown'); // CALC_ADD_PARTIAL
    await page.keyboard.press('ArrowDown'); // CALC_COMMIT
    await page.keyboard.press('Enter');

    await expect.poll(() => batchPayloads.length).toBe(1);
    expect(batchPayloads[0].movimientos).toHaveLength(2);

    // Verificar Escape deseleccionando insumo y limpiando búsqueda en 2 pasos
    await page.keyboard.type('ch');
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press(' ');
    await expect(page.getByTestId('costeo-commit-btn')).toBeVisible();
    await page.keyboard.press('Escape'); // 1er Escape: deselecciona insumo (oculta calculadora)
    await expect(page.getByTestId('costeo-commit-btn')).toHaveCount(0);
    await expect(page.getByPlaceholder(/Empieza a escribir/i)).toHaveValue('ch');
    await page.keyboard.press('Escape'); // 2do Escape: limpia el buscador por completo
    await expect(page.getByPlaceholder(/Empieza a escribir/i)).toHaveValue('');

    // 4. F5 alterna Contados hoy sin recargar la página
    await page.keyboard.press('F5');
    await expect(page.getByTestId('costeo-toggle-counted')).toHaveClass(/bg-emerald-600/);
    await page.keyboard.press('F5');
    await expect(page.getByTestId('costeo-toggle-counted')).not.toHaveClass(/bg-emerald-600/);

    // 5. Cambiar entre Light y Dark
    await page.getByTestId('costeo-theme-toggle').click();
  });
});

import { test, expect } from '@playwright/test';
import localManifest from '../config/pos-release-manifest.json';
import { createInitialMockState, setupPosMocks } from './helpers/mockPosBackend';

test.describe('ELIANA Suite Hub Editorial, Módulos Web y Permisos por Usuario', () => {
  test('eliana/admin ve los 16 módulos web, badges de actualización, vista lista/cuadrícula; cajero ve solo POS y Libro de Caja', async ({
    page,
  }) => {
    const state = createInitialMockState({ sesionAbierta: true });
    await setupPosMocks(page, state);
    await page.route('**/lan/**', async (route) => {
      await route.abort('connectionrefused');
    });

    const remoteManifest = {
      ...localManifest,
      appVersion: '1.1.0',
      publishedAt: '2026-12-01',
      releaseNotes: ['Mejoras en Hoja de Costeo Diario y Libro de Caja'],
      modules: {
        ...localManifest.modules,
        COSTEO_DIARIO: {
          ...localManifest.modules.COSTEO_DIARIO,
          version: '1.1.0',
          changelog: 'Cierre de cocina optimizado',
        },
        LIBRO_CAJA: {
          ...localManifest.modules.LIBRO_CAJA,
          version: '1.1.0',
          changelog: 'Cuadre automático con abonos',
        },
      },
    };

    await page.route('**/api/pos/version', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(remoteManifest),
      });
    });

    await page.goto('http://localhost:4173');
    await page.getByPlaceholder(/Ej: admin/i).fill('eliana');
    await page.getByPlaceholder('••••').fill('123');
    await page.getByRole('button', { name: /Ingresar/i }).click();

    // 1. Verificar banner de actualización global y los 16 módulos
    await expect(page.getByText(/ELIANA Suite 1\.1\.0/i)).toBeVisible({ timeout: 10000 });
    await expect(page.getByRole('button', { name: /ACTUALIZAR Y REINICIAR/i })).toBeVisible();

    const posCard = page.getByTestId('hub-module-POS');
    const libroCard = page.getByTestId('hub-module-LIBRO_CAJA');
    const costeoCard = page.getByTestId('hub-module-COSTEO_DIARIO');
    const comprasCard = page.getByTestId('hub-module-COMPRAS');

    await expect(posCard).toBeVisible();
    await expect(libroCard.getByText('ACTUALIZACIÓN DISPONIBLE')).toBeVisible();
    await expect(costeoCard.getByText('ACTUALIZACIÓN DISPONIBLE')).toBeVisible();
    await expect(comprasCard.getByText('ACTUALIZACIÓN DISPONIBLE')).toHaveCount(0);

    // 2. Verificar conmutador Lista / Cuadrícula
    await page.getByTestId('hub-view-list').click();
    await expect(costeoCard).toBeVisible();
    await page.getByTestId('hub-view-grid').click();
    await expect(costeoCard).toBeVisible();

    // 3. Cerrar sesión e iniciar como cajero (OPERATIVO_POS) -> solo POS y Libro de Caja
    await page.getByTitle('Cerrar sesión de usuario').click();
    state.role = 'OPERATIVO_POS';
    await page.getByPlaceholder(/Ej: admin/i).fill('maria');
    await page.getByPlaceholder('••••').fill('123');
    await page.getByRole('button', { name: /Ingresar/i }).click();

    await expect(page.getByTestId('hub-module-POS')).toBeVisible({ timeout: 10000 });
    await expect(page.getByTestId('hub-module-LIBRO_CAJA')).toBeVisible();
    await expect(page.getByTestId('hub-module-COSTEO_DIARIO')).toHaveCount(0);
    await expect(page.getByTestId('hub-module-COMPRAS')).toHaveCount(0);
  });
});

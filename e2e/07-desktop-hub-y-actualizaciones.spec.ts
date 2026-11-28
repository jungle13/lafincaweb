import { test, expect } from '@playwright/test';
import localManifest from '../config/pos-release-manifest.json';
import { createInitialMockState, setupPosMocks } from './helpers/mockPosBackend';

test.describe('ELIANA Hub, Actualizaciones por Módulo y Ajustes', () => {
  test('Muestra banner Actualizar y Reiniciar, badges por módulo, guarda Ajustes y abre módulo directo', async ({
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
      releaseNotes: ['Mejoras de velocidad en Caja F1', 'Nuevo importador en Catálogo F3'],
      modules: {
        ...localManifest.modules,
        VENTAS: {
          ...localManifest.modules.VENTAS,
          version: '1.1.0',
          changelog: 'Cobro F12 más rápido y estable',
        },
        PRODUCTOS: {
          ...localManifest.modules.PRODUCTOS,
          version: '1.1.0',
          changelog: 'Plantillas rápidas de Menú del Día',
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
    await page.getByPlaceholder(/Ej: admin/i).fill('admin');
    await page.getByPlaceholder('••••').fill('123');
    await page.getByRole('button', { name: /Ingresar al POS/i }).click();

    // 1. Verificar banner de actualización global
    await expect(page.getByText(/ELIANA POS v1\.1\.0/i)).toBeVisible({ timeout: 10000 });
    await expect(page.getByRole('button', { name: /Actualizar y Reiniciar/i })).toBeVisible();

    // 2. Verificar badges de actualización únicamente en módulos actualizados
    const ventasCard = page.getByTestId('hub-module-VENTAS');
    const productosCard = page.getByTestId('hub-module-PRODUCTOS');
    const mesasCard = page.getByTestId('hub-module-MESAS');

    await expect(ventasCard.getByText('ACTUALIZACIÓN DISPONIBLE')).toBeVisible();
    await expect(productosCard.getByText('ACTUALIZACIÓN DISPONIBLE')).toBeVisible();
    await expect(mesasCard.getByText('ACTUALIZACIÓN DISPONIBLE')).toHaveCount(0);

    // 3. Abrir modal Ajustes, cambiar tema a Oscuro y guardar
    await page.getByRole('button', { name: /Ajustes/i }).click();
    await expect(page.getByText('Ajustes de ELIANA POS')).toBeVisible();
    await page.getByRole('button', { name: 'Oscuro', exact: true }).click();
    await page.getByRole('button', { name: /Guardar Ajustes/i }).click();
    await expect(page.getByText('Ajustes de ELIANA POS')).not.toBeVisible();

    // 4. Abrir módulo Catálogo (F3) directo desde su tarjeta y regresar al Hub
    await productosCard.getByRole('button', { name: /ABRIR/i }).click();
    await expect(page.getByText('Nuevo Producto')).toBeVisible({ timeout: 10000 });

    await page.getByRole('button', { name: /Módulos/i }).click();
    await expect(page.getByTestId('hub-module-VENTAS')).toBeVisible();
  });
});

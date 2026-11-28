import { test, expect } from '@playwright/test';
import { createInitialMockState, setupPosMocks } from './helpers/mockPosBackend';

test.describe('F12 Checkboxes y Menú del Día Compuesto', () => {
  test('F12 Cobrar mantiene ítems desmarcados tras refresco y permite armar Menú del Día con teclado', async ({
    page,
  }) => {
    const state = createInitialMockState({
      sesionAbierta: true,
      extraProductos: [
        {
          id: 'prod-menu',
          codigo: 'MENU-01',
          nombre: 'Menú del Día',
          categoria: 'Almuerzos',
          precio_total: 20000,
          precio_neto: 20000,
          controla_inventario: false,
          existencia: 0,
          inv_minimo: 0,
          es_compuesto: true,
          precio_editable_pos: true,
          grupos_compuesto: [
            {
              id: 'g-1',
              producto_id: 'prod-menu',
              nombre: 'Sopa',
              orden: 0,
              obligatorio: true,
              min_selecciones: 1,
              max_selecciones: 1,
              opciones: [
                { id: 'op-1', grupo_id: 'g-1', nombre: 'Ajiaco', precio_adicional: 0, disponible: true, orden: 0 },
              ],
            },
            {
              id: 'g-2',
              producto_id: 'prod-menu',
              nombre: 'Proteína',
              orden: 1,
              obligatorio: true,
              min_selecciones: 1,
              max_selecciones: 1,
              opciones: [
                { id: 'op-2', grupo_id: 'g-2', nombre: 'Carne Asada', precio_adicional: 0, disponible: true, orden: 0 },
              ],
            },
          ],
        },
      ],
      ordenes: [
        {
          id: 'ord-test-1',
          consecutivo: 'ORD-001',
          fecha: '2026-11-28',
          caja_nombre: 'CAJA PRINCIPAL',
          cajero_nombre: 'ADMIN TEST',
          mesero_nombre: null,
          canal_venta: 'SALON_MESA',
          mesa_numero: 1,
          cliente_nombre: null,
          cliente_telefono: null,
          cliente_direccion: null,
          domiciliario_nombre: null,
          costo_domicilio: 0,
          estado_domicilio: null,
          subtotal_bruto: 56000,
          descuento: 0,
          propina: 0,
          gran_total: 56000,
          metodo_pago: 'PENDIENTE',
          pago_efectivo: 0,
          pago_datafono: 0,
          pago_transferencia: 0,
          estado: 'ABIERTA',
          precuenta_impresa_veces: 0,
          pagos_detalle: [],
          items: [
            {
              id: 'item-1',
              orden_id: 'ord-test-1',
              producto_id: 'prod-1',
              codigo_producto: '001',
              nombre_producto: 'Punta de Anca 350g',
              categoria: 'CARNES',
              estacion_comanda: 'PARRILLA',
              cantidad: 1,
              unidad: 'Und',
              precio_unitario: 48000,
              subtotal: 48000,
              notas_comanda: null,
              estado_comanda: 'PENDIENTE',
            },
            {
              id: 'item-2',
              orden_id: 'ord-test-1',
              producto_id: 'prod-2',
              codigo_producto: '002',
              nombre_producto: 'Limonada Natural',
              categoria: 'BEBIDAS',
              estacion_comanda: 'BARRA',
              cantidad: 1,
              unidad: 'Und',
              precio_unitario: 8000,
              subtotal: 8000,
              notas_comanda: null,
              estado_comanda: 'PENDIENTE',
            },
          ],
        },
      ],
    });

    await setupPosMocks(page, state);

    await page.goto('/pos');
    await expect(page.getByText('Punta de Anca 350g').first()).toBeVisible({ timeout: 10000 });

    // 1. Abrir F12 Cobrar y desmarcar un ítem
    await page.getByRole('button', { name: 'F12 - Cobrar' }).click();
    await expect(page.getByText(/F12 — Cobrar \/ Cerrar/i)).toBeVisible({ timeout: 5000 });
    const checkboxes = page.locator('input[type="checkbox"]');
    await expect(checkboxes.first()).toBeChecked();
    await checkboxes.first().uncheck();
    await expect(checkboxes.first()).not.toBeChecked();

    // Esperar a que un ciclo de polling pase (>3s) y verificar que no se vuelva a marcar solo
    await page.waitForTimeout(3500);
    await expect(checkboxes.first()).not.toBeChecked();
    await page.keyboard.press('Escape');

    // 2. Probar asistente paso a paso de Menú del Día con teclas 1 -> 1 -> Enter
    await page.getByText('Menú del Día').first().click();
    await expect(page.getByText('Elige Sopa')).toBeVisible();
    await page.keyboard.press('1');
    await expect(page.getByText('Elige Proteína')).toBeVisible();
    await page.keyboard.press('1');
    await expect(page.getByText('Resumen del Armado')).toBeVisible();
    await page.keyboard.press('Enter');
    await expect(page.getByText('Resumen del Armado')).not.toBeVisible();
  });
});

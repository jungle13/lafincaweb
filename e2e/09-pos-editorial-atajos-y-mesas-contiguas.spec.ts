import { test, expect } from '@playwright/test';

test.describe('ELIANA POS: Diseño Editorial 1px Claro/Oscuro, Atajos Alt+Q/V/U y Mesas Contiguas', () => {
  test('Alterna Claro/Oscuro 1px en todas las vistas, desasigna a Mostrador (Alt+Q), mueve (Alt+V) y une mesas contiguas (Alt+U)', async ({
    page,
  }) => {
    test.setTimeout(60000);
    const posActions: any[] = [];
    const today = new Date().toISOString().slice(0, 10);

    let mesasState = [
      { id: 'm-8', numero: 8, nombre: 'Mesa 8', zona: 'Salón Principal', capacidad: 4, estado: 'LIBRE', orden_activa_id: null },
      { id: 'm-9', numero: 9, nombre: 'Mesa 9', zona: 'Salón Principal', capacidad: 4, estado: 'OCUPADA', orden_activa_id: 'ord-1' },
      { id: 'm-10', numero: 10, nombre: 'Mesa 10', zona: 'Salón Principal', capacidad: 6, estado: 'LIBRE', orden_activa_id: null },
      { id: 'm-11', numero: 11, nombre: 'Mesa 11', zona: 'Terraza', capacidad: 4, estado: 'LIBRE', orden_activa_id: null },
    ];

    let ordenesState: any[] = [
      {
        id: 'ord-1',
        consecutivo: 'POS-009',
        fecha: today,
        caja_nombre: 'Caja 1',
        cajero_nombre: 'Admin',
        mesero_nombre: 'Carlos',
        canal_venta: 'SALON_MESA',
        mesa_numero: 9,
        mesas_unidas: [9],
        cliente_nombre: null,
        cliente_telefono: null,
        cliente_direccion: null,
        domiciliario_nombre: null,
        costo_domicilio: 0,
        estado_domicilio: null,
        subtotal_bruto: 35000,
        descuento: 0,
        propina: 0,
        gran_total: 35000,
        metodo_pago: 'PENDIENTE',
        pago_efectivo: 0,
        pago_datafono: 0,
        pago_transferencia: 0,
        estado: 'ABIERTA',
        precuenta_impresa_veces: 0,
        items: [],
        pagos_detalle: [],
      },
    ];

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

    await page.route('**/api/pos**', async (route) => {
      const req = route.request();
      if (req.method() === 'GET') {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            success: true,
            mesas: mesasState,
            ordenes: ordenesState,
            productos: [
              {
                id: 'p-1',
                codigo: 'P001',
                nombre: 'Churrasco 300g',
                categoria: 'PLATOS',
                precio_total: 35000,
                precio_neto: 35000,
                existencia: 10,
              },
            ],
            sesionActiva: {
              id: 'ses-1',
              caja_nombre: 'Caja 1',
              cajero_nombre: 'Admin',
              numero_turno: 1,
              base_inicial: 200000,
              hora_apertura: new Date().toISOString(),
              estado: 'ABIERTA',
            },
            cajasLibres: [],
            cajasAbiertasHoy: ['Caja 1'],
            operarios: [],
            categorias: [{ id: 'cat-1', nombre: 'PLATOS', es_inventariable: false, orden: 1 }],
            zonas: [
              { id: 'z-1', nombre: 'Salón Principal', orden: 1 },
              { id: 'z-2', nombre: 'Terraza', orden: 2 },
            ],
            clientes: [],
            eventosTurno: [],
            creditosClientes: [],
            devolucionesDia: [],
            corteDepartamentos: [],
            flujoEfectivoDetallado: [],
            consumosInternosHoy: [],
            movimientosInventario: [],
            salidasDiaCaja: 0,
            abonosEfectivoHoy: 0,
            entradasEfectivoHoy: 0,
            devolucionesEfectivoHoy: 0,
            gananciaEstimadaHoy: 0,
            jornadaCerradaTotal: false,
          }),
        });
        return;
      }

      const body = req.postDataJSON();
      posActions.push(body);

      if (body?.action === 'UNIR_MESA_CONTIGUA') {
        const target = Number(body.mesa_contigua_numero);
        ordenesState[0] = { ...ordenesState[0], mesa_numero: 9, mesas_unidas: [9, target] };
        mesasState = mesasState.map((m) =>
          m.numero === 9 || m.numero === target ? { ...m, estado: 'OCUPADA', orden_activa_id: 'ord-1' } : m
        );
      } else if (body?.action === 'CAMBIAR_CANAL_ORDEN') {
        if (body.canal_venta === 'MOSTRADOR_LLEVAR') {
          ordenesState[0] = {
            ...ordenesState[0],
            canal_venta: 'MOSTRADOR_LLEVAR',
            mesa_numero: null,
            mesas_unidas: [],
          };
          mesasState = mesasState.map((m) => ({ ...m, estado: 'LIBRE', orden_activa_id: null }));
        } else if (body.canal_venta === 'SALON_MESA') {
          const dest = Number(body.mesa_numero);
          ordenesState[0] = {
            ...ordenesState[0],
            canal_venta: 'SALON_MESA',
            mesa_numero: dest,
            mesas_unidas: [dest],
          };
          mesasState = mesasState.map((m) =>
            m.numero === dest
              ? { ...m, estado: 'OCUPADA', orden_activa_id: 'ord-1' }
              : { ...m, estado: 'LIBRE', orden_activa_id: null }
          );
        }
      }

      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ success: true, orden: ordenesState[0] }),
      });
    });

    await page.goto('/pos');
    await expect(page.getByText('VENTA — Mesa 9')).toBeVisible({ timeout: 10000 });

    // 1. Verificar estilo editorial 1px (0px radius) y cambio Claro/Oscuro
    const rootShell = page.locator('.eliana-pos-editorial').first();
    await expect(rootShell).toHaveAttribute('data-pos-theme', 'LIGHT');
    const navRadius = await page.getByTestId('pos-nav-VENTAS').evaluate((el) => getComputedStyle(el).borderRadius);
    expect(navRadius).toBe('0px');

    await page.getByTestId('pos-theme-toggle').click();
    await expect(rootShell).toHaveAttribute('data-pos-theme', 'DARK');
    const darkBg = await rootShell.evaluate((el) => getComputedStyle(el).backgroundColor);
    expect(darkBg).toBe('rgb(13, 13, 15)');
    await page.getByTestId('pos-theme-toggle').click();
    await expect(rootShell).toHaveAttribute('data-pos-theme', 'LIGHT');

    // 2. Alt+U abre tab 'Unir con Mesa Contigua', muestra solo Mesa 8 y Mesa 10 (NO Mesa 11 de otra zona)
    await page.keyboard.press('Alt+u');
    await expect(page.getByTestId('pos-table-transfer-modal')).toBeVisible();
    await expect(page.getByTestId('unir-contigua-btn-8')).toBeVisible();
    await expect(page.getByTestId('unir-contigua-btn-10')).toBeVisible();
    await expect(page.getByTestId('unir-contigua-btn-11')).toHaveCount(0);

    await page.getByTestId('unir-contigua-btn-10').click();
    await expect(page.getByText('VENTA — Mesa 9 + 10')).toBeVisible();

    // 3. Verificar en F2 Mesas que ambas mesas (9 y 10) aparecen ocupadas
    await page.keyboard.press('F2');
    await expect(page.getByTestId('pos-mesa-card-9')).toContainText('OCUPADA');
    await expect(page.getByTestId('pos-mesa-card-10')).toContainText('OCUPADA');
    await page.keyboard.press('F1');

    // 4. Alt+Q desasigna la mesa y vuelve por defecto a Mostrador
    await page.keyboard.press('Alt+q');
    await expect(page.getByText(/VENTA — Mostrador/i)).toBeVisible();

    // 5. Alt+V abre Mover de Mesa y asigna Mesa 8
    await page.keyboard.press('Alt+v');
    await expect(page.getByTestId('transfer-tab-MOVER')).toBeVisible();
    await page.getByTestId('mover-mesa-btn-8').click();
    await expect(page.getByText('VENTA — Mesa 8')).toBeVisible();
  });
});

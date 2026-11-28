# ELIANA POS — Matriz de Funcionalidades, Estado Real y Escenarios de Testing

**Proyecto:** ELIANA POS (Web + Escritorio Windows)  
**Última actualización:** 2026-11-25  
**Propósito:** Guía en palabras sencillas para verificar qué está 100% funcional, qué tiene limitaciones actuales, y qué escenarios debe probar cada módulo antes y después de cualquier cambio.

---

## Resumen Ejecutivo: ¿Qué está funcional hoy y qué NO?

| Estado | Funcionalidades |
| :--- | :--- |
| **FUNCIONAL (Probado y activo)** | Login y roles (Admin / Supervisor / Cajero), vinculación única de caja por PC, apertura/cierre de turnos (parcial y total), ventas rápidas (`F1`), mapa de mesas por zonas (`F2`), domicilios (`Shift+F2`), comandas por estación (`F6`), cobro en 2 pasos (`F12`) con efectivo/mixto/parcial/propina/descuento/crédito, salidas `F8` con Recibo de Caja único (`RC-XXXXX`) en 4 categorías (incluyendo `Préstamo / Anticipo` sin contaminar P&G), creación rápida de insumos, Libro de Caja coherente con el POS + Bitácora Cronológica, Torre de Control (`/admin-pos`), impresión térmica TCP `:9100` con tildes (`CP850`), apertura cajón RJ11, app de escritorio empaquetada independiente de Vercel + motor LAN `:4545` + sincronización bidireccional, y suite automática Vitest + Rust + Playwright (`npm run test:all`). |
| **FUNCIONAL CON CONDICIONES** | **Modo Offline / Red Local LAN:** requiere haber abierto el nuevo `.exe` 1 vez con internet para descargar usuarios, catálogo y caja vinculada, y abrir el puerto TCP `4545` en Windows Firewall de la Caja Principal si habrá más de 1 equipo.<br>**Impresión térmica:** directa por red Ethernet/Wi-Fi (`IP:9100`); si la impresora es solo USB cae al diálogo normal de Windows (sin pulso automático de cajón). |
| **NO IMPLEMENTADO / LIMITACIÓN ACTUAL** | Facturación electrónica ante la DIAN (XML/CUFE), integración directa con datáfono bancario (se digita el monto manual), alertas automáticas por Telegram (desactivadas por decisión operativa), módulo de gestión/abonos de cuentas por cobrar a empleados (hoy `Préstamo / Anticipo` solo genera el Recibo de Caja soporte), auto-actualización automática del `.exe` (se instala descargando el nuevo instalador). |

---

## Módulo 1: Acceso, Roles y Vinculación de Caja

**Estado:** FUNCIONAL (Validado en Vitest + Playwright)

### Escenarios de prueba en palabras sencillas
1. **Entrar con usuario y clave correctos:** Si escribo un usuario y contraseña válidos (Admin, Supervisor o Cajero), el sistema me deja entrar al POS.
2. **Entrar con clave incorrecta:** Si escribo mal la clave, el sistema rechaza el acceso y muestra un mensaje claro de error.
3. **Permisos de Cajero (`OPERATIVO_POS`):** Un cajero puede vender y cobrar, pero si intenta entrar a *Administración POS*, *Compras*, *Costeo* o *Operarios*, el sistema se lo bloquea.
4. **Vincular un computador a una caja:** La primera vez que abro el POS en un PC nuevo, elijo una caja libre (creada en el Admin Web) y pongo su contraseña de caja; ese PC queda amarrado a esa caja.
5. **Evitar que dos PCs usen la misma caja:** Si otro computador intenta tomar una caja que ya está vinculada, el sistema lo rechaza y avisa que el Admin debe presionar *"Liberar PC"*.
6. **Volver a entrar después de un cierre parcial:** Si cierro mi turno parcial, al volver a la pantalla de apertura el PC sigue reconociendo su caja vinculada sin decir *"No hay cajas libres"*.

---

## Módulo 2: Apertura de Turno y Protección de Caja

**Estado:** FUNCIONAL (Validado en Playwright)

### Escenarios de prueba en palabras sencillas
1. **No se puede vender sin turno abierto:** Si nadie ha abierto turno en esa caja, la pantalla muestra únicamente el formulario de apertura de turno y no deja facturar.
2. **Abrir turno con base inicial:** Escribo la contraseña de la caja y el dinero base con el que arranco (ej. `$500.000`) y entro a la pantalla de ventas.
3. **No permitir base negativa:** El sistema no debe aceptar valores negativos como base inicial.
4. **Protección al cerrar la ventana:** Si intento cerrar la ventana del `.exe` mientras el turno sigue abierto, el sistema pregunta y protege para no dejar la caja abierta por accidente.

---

## Módulo 3: Ventas Rápidas (`F1`) y Carrito

**Estado:** FUNCIONAL (Validado en Vitest + Playwright)

### Escenarios de prueba en palabras sencillas
1. **Agregar productos rápido:** Puedo agregar platos haciendo clic, buscando por nombre + `Enter`, o escaneando código de barras.
2. **Cambiar cantidades y ver total exacto:** Al subir o bajar cantidad de un plato, el subtotal y el total de la cuenta se recalculan al instante sin errores de redondeo.
3. **Notas para cocina:** Al seleccionar un plato del ticket y presionar `Enter`, puedo escribir indicaciones (ej. *"Término medio, sin cebolla"*) y quedan guardadas en la comanda.
4. **Doble clic rápido (sin duplicar):** Si el cajero hace doble clic nervioso al agregar o cobrar, el sistema no duplica el pedido ni el cobro.

---

## Módulo 4: Mesas (`F2`), Comandas (`F6`) y Domicilios (`Shift+F2`)

**Estado:** FUNCIONAL (Validado en Rust LAN + API ACID)

### Escenarios de prueba en palabras sencillas
1. **Ocupar y liberar mesa automáticamente:** Cuando abro un pedido en la Mesa 2, la mesa cambia a *OCUPADA*; cuando se cobra o se anula la cuenta, vuelve a *LIBRE*.
2. **Cambiar un cliente de mesa:** Si una familia se pasa de la Mesa 2 a la Mesa 5, puedo mover la cuenta sin perder ningún plato ni abono previo.
3. **Comandar a cocina (`F6`) sin repetir platos:** Si ya envié 2 carnes a cocina y luego el cliente pide 1 bebida más, al volver a comandar solo se envía la bebida nueva. Si presiono `F6` sin platos nuevos, el sistema pregunta si realmente quiero reenviar la comanda.
4. **Tomar un domicilio (`Shift+F2`):** Puedo registrar nombre, teléfono, dirección, costo de domicilio (se suma al total) y cambiar el estado del envío (*Pendiente*, *En camino*, *Entregado*).
5. **Si falla la impresora de cocina:** Si la impresora está apagada o sin papel, la venta NO se pierde; sale un aviso rojo con botón para **Reintentar impresión**.

---

## Módulo 5: Cobro (`F12`), Pagos Mixtos, Parciales, Propinas y Créditos

**Estado:** FUNCIONAL (Validado en Vitest + Playwright)

### Escenarios de prueba en palabras sencillas
1. **Cobro en efectivo en 2 pasos (cajón):** Presiono `F12`, ingreso el billete con el que paga el cliente, veo el cambio exacto a devolver; primer clic en **Cobrar** abre el cajón y segundo clic **Confirmar Pago e Imprimir Ticket** cierra la venta.
2. **Pago insuficiente bloqueado:** Si la cuenta es `$48.000` y digito `$40.000` en efectivo, el sistema no deja cerrar la factura como pagada.
3. **Pago mixto:** Si un cliente paga `$50.000` en efectivo, `$30.000` por Nequi/Transferencia y `$20.000` con datáfono, el sistema registra cada valor en su medio de pago correspondiente.
4. **Dividir cuenta / Pagos parciales:** Puedo marcar solo ciertos platos de una mesa para cobrarle a una persona primero y dejar el resto pendiente hasta saldar la mesa completa.
5. **Propinas y descuentos:** Si agrego 10% de propina o un descuento con motivo, el total final refleja exactamente `Subtotal - Descuento + Propina + Domicilio`.
6. **Crédito / Fiado:** Puedo enviar una cuenta a crédito de un cliente registrado y luego recibir abonos en caja.

---

## Módulo 6: Seguridad Antifraude, Anulaciones y Devoluciones

**Estado:** FUNCIONAL (Validado en Vitest + BD Inmutable)

### Escenarios de prueba en palabras sencillas
1. **PIN de supervisor obligatorio para cajeros:** Si un cajero intenta anular un plato ya comandado, anular una factura, hacer una devolución o abrir el cajón sin venta, el sistema exige un PIN de Supervisor validado en el servidor.
2. **PIN incorrecto bloquea la acción:** Si digita un PIN falso, la operación no se realiza.
3. **Auditoría imposible de borrar:** Toda anulación, devolución o apertura de cajón queda grabada en la base de datos con fecha, hora, cajero y supervisor que autorizó; nadie puede editar ni borrar ese historial.

---

## Módulo 7: Entradas (`F7`), Salidas (`F8`) y Recibos de Caja Únicos (`RC-XXXXX`)

**Estado:** FUNCIONAL (Validado en Vitest + Playwright)

### Escenarios de prueba en palabras sencillas
1. **Toda salida genera un Recibo de Caja único:** Al registrar cualquier salida con `F8`, el sistema asigna automáticamente un número único (`RC-00001`, `RC-00002`, ...) y ofrece imprimir el recibo térmico con espacio para firma de quien recibe el dinero.
2. **4 categorías claras navegables con flechas (`←` / `→`):**
   - **Gasto Operativo:** permite elegir categorías predefinidas (*Servicios Públicos, Arrendamiento, Adecuaciones, Transportes, Hielo y Gas, etc.*) o crear una categoría nueva al vuelo.
   - **Costo / Insumo:** permite buscar un insumo existente, ver su unidad, poner cantidad y costo total (calcula el costo unitario), y si el insumo no existe permite **crearlo rápido ahí mismo** (incluso siendo cajero).
   - **Turno / Nómina:** pide nombre del empleado (con sugerencias o texto libre), descripción y monto.
   - **Préstamo / Anticipo:** pide nombre del empleado, motivo y monto; genera su Recibo de Caja soporte `RC-XXXXX` y descuenta el efectivo de caja, **pero NO contamina los gastos ni el P&G del restaurante**.
3. **Manejo 100% con teclado:** Puedo moverme entre las 4 categorías con `←`/`→`, bajar con `↓`/`Enter`, elegir en listas con `↑`/`↓` y confirmar sin soltar el teclado.

---

## Módulo 8: Cierre de Caja y Libro de Caja (`/libros-apoyo`)

**Estado:** FUNCIONAL (Validado en Vitest + Playwright)

### Escenarios de prueba en palabras sencillas
1. **Ecuación clara del efectivo:** `Base Inicial + Ventas Efectivo + Entradas F7 - Salidas F8 = Efectivo Esperado`. Al comparar contra el `Efectivo Contado` en el cierre del POS, muestra exactamente si está **CUADRADA ($0)**, **SOBRANTE (+$X)** o **FALTANTE (-$X)** (sin el error anterior de ignorar la base inicial).
2. **Tarjetas de Turno completas:** Cada turno en Libro de Caja muestra hora de apertura, hora de cierre, duración (`Xh Ym`), ventas por cada medio de pago con cantidad de facturas, base inicial, entradas, salidas y cuadre real.
3. **Sin botones duplicados:** En Libro de Caja ya NO aparecen botones de *Cierre Parcial*, *Cierre Total*, *Recibir Turno*, *Guardar Arqueo Admin* ni la barra lateral *Hojas por Fecha* (todo cierre/arqueo se hace únicamente en el POS).
4. **Bitácora Cronológica:** Muestra paso a paso con hora exacta todo lo ocurrido en el día (aperturas, cierres, entradas, salidas con su número `RC-XXXXX` y eventos de auditoría) con filtros rápidos.

---

## Módulo 9: Escritorio Autónomo (`.exe`), Modo Offline y Red Local (LAN `:4545`)

**Estado:** FUNCIONAL EN CÓDIGO (Requiere instalar el nuevo `.exe` compilado y probar en 2 PCs físicos del local)

### Escenarios de prueba en palabras sencillas
1. **Arranque sin internet:** Después de abrir el nuevo `.exe` 1 vez con internet (para descargar catálogo y usuarios), puedo desconectar el internet, cerrar y volver a abrir el `.exe`: abre al instante desde disco y deja entrar con mi usuario/clave offline.
2. **Vender sin internet:** Sin internet puedo abrir turno, abrir mesas, agregar platos, imprimir comandas en cocina (`:9100`), cobrar y sacar recibos temporales (`RC-OFF-0001`).
3. **Comunicación entre cajas en red local:** Si hay una Caja Auxiliar apuntando a la IP fija de la Caja Principal (`192.168.1.50:4545`), ambas comparten mesas y pedidos usando solo el router local sin internet.
4. **Sincronización bidireccional automática al volver internet:** Apenas regresa el internet, la Caja Principal primero **sube** todas las ventas/salidas hechas sin internet al servidor (sin duplicar nada) y luego **descarga** los cambios de precios, productos, cajas o usuarios hechos en el Admin Web.

---

## Cómo ejecutar las pruebas automáticas antes de cada cambio

| Comando | Para qué sirve |
| :--- | :--- |
| `npm run test:all` | Corre todas las pruebas (Lógica contable Vitest + Motor LAN Rust + Navegador Chromium Playwright). |
| `npm run test:e2e:ui` | Abre una ventana visual para ver al robot operar tu POS paso a paso. |
| `npm run test:codegen` | Abre tu POS con grabador para crear nuevas pruebas automáticas mientras haces clic normalmente. |

# Plan Quirúrgico de Auditoría y Ejecución — Comandero Android (Capacitor APK)

- **Estado:** Auditoría completada en modo **SOLO LECTURA** (`0` archivos de código fuente modificados).
- **Motor de ejecución objetivo:** Helium Medium (2 paquetes atómicos e independientes).
- **Esquema SQL / Migraciones:** **`0-SQL`** (ninguna tabla, columna, trigger ni RPC nueva o alterada).

---

## 0. Regla Suprema: Zona Congelada e Invariantes Intocables

Queda **terminantemente prohibido** modificar cualquiera de los siguientes archivos y flujos en ambos paquetes:

- **Rust / Tauri / SQLite local:** `src-tauri/src/main.rs`, `src-tauri/src/winspool_native.rs`, `src-tauri/src/local_db.rs`.
- **Seguridad, RBAC, Ruteo LAN y Motores Financieros/Outbox:** `middleware.ts`, `lib/rbacPermissions.ts`, `lib/posLanRouting.ts`, `lib/posCashCloseCore.ts`, `lib/posSplitBillingEngine.ts`, `lib/posOutboxSyncEngine.ts`.
- **Shell de Escritorio y Base de Datos:** `components/pos/PosAppShell.tsx` (**`0` ediciones en Paquete 1 y Paquete 2**), `supabase/migrations/*` (**`0-SQL`**).
- **Flujos congelados en producción:** Caja Principal, Cajas Auxiliares, Comandero PC (`COMANDERO_PC`), Corte X/Z, `F12` Cobrar / Subcuentas, auto-reconexión (`WP-AUTO-RECONNECT-FIX-01`) y periféricos locales configurados (impresoras USB/TCP, monederos RJ11 y básculas).
- **Invariante estricto de periféricos en APK móvil:** El aplicativo Android (`components/comandero/*`, `comandero-apk/*`, `lib/comanderoLanClient.ts`) es **100% consumidor de solo lectura** de `cajasCatalogo` y `dispositivos`. **NUNCA** invoca `POST :4545/lan/peripherals`, `POST :4545/lan/sync-cache`, `/api/admin-pos/dispositivos` ni `/api/admin-pos/cajas`, ni escribe, limpia o sobrescribe `pos_dispositivos`, `pendingPeripheralSync` ni el estado LAN `:4545` de Caja Principal.

---

## PAQUETE 1: `WP-APK-FIX-OWNERSHIP-AND-UI-01` (Solo Capa Comandero Android)

### Objetivo Funcional
Eliminar el falso bloqueo `"Mesa asignada a otro mesero (solo lectura)."` al operar tickets propios (incluyendo Menú del Día, grupos, notas, cantidades y cambio de mesero), alinear la paridad visual/operativa del APK con `COMANDERO_PC` (`WP-UX-OPS-FLOW-01` / `WP-PAR-02`) sin tocar `COMANDERO_PC`, y transformar `"Mis Ventas"` en una vista nativa Android a pantalla completa con navegación `←` y scroll controlado.

---

### 1.1. Causa Raíz Exacta (`archivo + línea`)

#### A. Bug `"Mesa asignada a otro mesero (solo lectura)."` en tickets propios (ej. `CAROLINA` en Mesa 3 o Para Llevar)

1. ** Contrato del validador de propiedad en servidores (referencia congelada):**
   - **LAN `:4545` (`src-tauri/src/main.rs:7955-8017`):** Cuando `rol_terminal == "COMANDERO"`, `LanStore::apply_and_queue_action` extrae `actor_raw = op_json.get("cajero_nombre").or_else(|| op_json.get("mesero_nombre")).unwrap_or("")`. Si la orden abierta en `root["ordenes"]` tiene propietario (`mesero_nombre` o `creado_por_usuario`, ej. `"CAROLINA"`) y `owner.to_lowercase() != actor_norm` (donde `actor_norm` queda `""` vacío cuando se omiten ambos campos), `:4545` rechaza con HTTP `403` `FOREIGN_ORDER_READONLY`: **`"Mesa asignada a otro mesero (solo lectura)."`**.
   - **Datos Móviles / Nube (`app/api/pos/comandero-bridge/route.ts:488-509`):** Extrae `const cajeroNombre = String(body?.cajero_nombre || 'Mesero').trim()` (sin fallback a `mesero_nombre`) y compara `isSameOwnerOrAdmin(ord)` contra `ord.mesero_nombre` (`"CAROLINA"`). Si falta `cajero_nombre`, `cajeroNombre` vale `"Mesero" !== "CAROLINA"` y devuelve `403` (`FOREIGN_ORDER_READONLY` en líneas `973`, `1255`, `1383`, `1484`, `1528`, `1601`).

2. **Omisión de `cajero_nombre` y `mesero_nombre` en mutaciones subsecuentes del APK (`components/comandero/ComanderoMobileApp.tsx` + `lib/comanderoLanClient.ts`):**
   - Al abrir mesa (`handleOpenMesa`, `ComanderoMobileApp.tsx:945-952`) o crear Para Llevar (`handleCreateParaLlevar`, `ComanderoMobileApp.tsx:1002-1008`), el APK **sí** envía `mesero_nombre: activeWaiter.nombre_cajero` y `cajero_nombre: activeWaiter.nombre_cajero`, sellando la orden a nombre de `"CAROLINA"`.
   - Sin embargo, `sendComanderoOpSmart` (`lib/comanderoLanClient.ts:764-775`) construye `bodyObj` **sin** inyectar identidad del mesero activo, y las **9 mutaciones posteriores** en `ComanderoMobileApp.tsx` omiten `cajero_nombre` (y 7 de ellas omiten también `mesero_nombre`):
     - **`ComanderoMobileApp.tsx:1615-1660` (`handleUpdateGroupItem` → `ACTUALIZAR_ITEM_GRUPO_ORDEN`) — Disparador directo en Menú del Día:** Al elegir el paso 2 del Menú del Día (ej. Principio/Sopa/Bandeja tras Proteína), `useMenuDelDiaFlow` emite `UPDATE_ITEM` hacia `handleUpdateGroupItem`, el cual envía `buildAtomicGroupConsolidationPayload(...)` (`lib/posSharedOrderCore.ts:173-224`) que contiene únicamente `{ orden_id, item_id, group_instance_id, producto_id, ... }` **sin `cajero_nombre` ni `mesero_nombre`**. `:4545` recibe `actor_norm = ""` contra `owner = "carolina"`, devuelve `403`, ejecuta `onDefinitive4xxRollback` (`ComanderoMobileApp.tsx:1666-1673`), revierte la selección y lanza el toast **`"Mesa asignada a otro mesero (solo lectura)."`**.
     - **`ComanderoMobileApp.tsx:1277-1284` (`handleApplyMenuDiaSurcharge` → `APLICAR_RECARGO_MENU_DIA`):** Omite `cajero_nombre` y `mesero_nombre` → falla `403` al elegir proteína con recargo.
     - **`ComanderoMobileApp.tsx:1136-1142` (`addProductDirect`, rama consolidación → `ACTUALIZAR_ITEM_PRECIO_CANTIDAD`):** Omite `cajero_nombre` y `mesero_nombre` → falla `403` al tocar por 2ª vez un producto pendiente.
     - **`ComanderoMobileApp.tsx:1152-1171` (`addProductDirect`, rama inserción → `ABRIR_O_AGREGAR_ORDEN`):** Envía `mesero_nombre` pero **omite `cajero_nombre`** → falla `403` en Datos Móviles (`"Mesero" !== "CAROLINA"`).
     - **`ComanderoMobileApp.tsx:1396-1408` y `1419-1439` (`handleAddGroupItems`):** Rama `ACTUALIZAR_ITEM_GRUPO_ORDEN` omite ambos; rama `ABRIR_O_AGREGAR_ORDEN` omite `cajero_nombre`.
     - **`ComanderoMobileApp.tsx:1762-1772` (`handleChangeQty`):** Omite `cajero_nombre` y `mesero_nombre`.
     - **`ComanderoMobileApp.tsx:1819-1823` (`handleUpdateNote`) y `1867-1870` (`handleUpdateOrderNote`):** Omiten `cajero_nombre` y `mesero_nombre`.
     - **`ComanderoMobileApp.tsx:1918-1921` (`handleRemoveItem`) y `2145-2167` (`handleSendComanda`):** Omiten `cajero_nombre` y `mesero_nombre`.

3. **Fuga de estado y carrera asíncrona al seleccionar/cambiar mesero (`ComanderoMobileApp.tsx:805-812`, `921-929`, `986-992`, `2614-2620`):**
   - `onSelectWaiter` (`ComanderoMobileApp.tsx:2614-2620`) y el listener `backButton` (`ComanderoMobileApp.tsx:805-812`) no limpian `setExplicitForeignPreviewOrderId(null)`, permitiendo que un ID previsualizado en solo lectura quede colgado entre cambios de mesero.
   - `applyOptimisticOpenTable` (`ComanderoMobileApp.tsx:921-929`) y `createOptimisticOrderBase` (`ComanderoMobileApp.tsx:986-992`) no sellan `creadoPorUsuario: activeWaiter.nombre_cajero` ni `cajaId`/`comanderaOrigenId` desde el milisegundo 0, y los callbacks encolados en `runQueuedOrderMutation` deben capturar un snapshot inmutable `waiterName = activeWaiter.nombre_cajero` al momento de encolar para no contaminarse si la mesera cierra sesión antes de que termine el flush HTTP.

#### B. Brechas de Paridad vs `COMANDERO_PC` (`WP-UX-OPS-FLOW-01` / `WP-PAR-02`)

Según `lib/posTerminalCapabilities.ts:179-182` (validado en `tests/posUxOpsFlow01.test.ts:44-76`):
- `canManageManualTableState` es `false` para `COMANDERO_PC` y `COMANDERO_ANDROID`.
- `canAssignStaffToOrder` es `false` para `COMANDERO_PC` y `COMANDERO_ANDROID`.

Discrepancias actuales en componentes exclusivos de Android:
1. **Botón `Estado` manual habilitado indebidamente en Android:**
   - `components/comandero/ComanderoMobileApp.tsx:2691` pasa `onManageManualTableState={(m) => setManualStateMesaTarget(m)}` a `ComanderoTablesScreen` y monta `PosTableManualStateModal` en `ComanderoMobileApp.tsx:2760-2796`.
   - `components/comandero/ComanderoTablesScreen.tsx:734-745` renderiza siempre el botón `"Estado"` en cada mesa libre aunque `onManageManualTableState` no deba estar disponible, y `ComanderoTablesScreen.tsx:148-155` + `720-728` ofrece `"Tocar para liberar / editar →"` en mesas con bloqueo manual.
2. **Chip interactivo de personal dentro del header de orden (`Asignar Personal` / cambio de mesero dentro del ticket):**
   - En `COMANDERO_PC` (`PosAppShell.tsx:9695`), `Asignar Personal` está bloqueado (`perms.canAssignStaffToOrder === false`). En Android tampoco existe acción `ASIGNAR_MESERO_ORDEN`, pero `components/comandero/ComanderoOrderScreen.tsx:480-490` renderiza en el header del ticket un botón `<button onClick={onSwitchWaiter} title="Cambiar de Mesero"><UserCheck /> {waiterName}</button>` que simula asignación/cambio de personal dentro de una cuenta abierta y expulsa abruptamente la sesión a mitad del pedido. Debe convertirse en badge informativo no destructivo del mesero titular (manteniendo el botón de cambio de mesera únicamente en la cabecera de `ComanderoTablesScreen.tsx:419-427`, igual que `COMANDERO_PC`).
3. **Etiqueta `"Prefactura"` en lugar de `"Precuenta"` (`WP-PAR-02`):**
   - `components/comandero/ComanderoOrderScreen.tsx:802` renderiza `"Prefactura"` en la barra de solo lectura.
   - `components/comandero/ComanderoOrderScreen.tsx:830` renderiza `"Imprimir Prefactura"` en el menú `...`.
   - `components/comandero/ComanderoOrderScreen.tsx:1429` renderiza `"Prefactura"` en el pie del resumen de cuenta.
   - En `COMANDERO_PC` y `ComanderoTablesScreen.tsx:669` el estándar único es **`Precuenta`** / **`Imprimir Precuenta`**.

#### C. `"Mis Ventas"` como modal flotante en lugar de vista nativa Android a pantalla completa

1. `components/comandero/ComanderoMyMovementsModal.tsx:397-426` solo soporta layout de modal flotante centrado (`fixed inset-0 z-[120] bg-black/60 ... max-w-3xl max-h-[90dvh] rounded-2xl`) con botón `X`.
2. `components/comandero/ComanderoMobileApp.tsx:2798-2815` lo monta como overlay encima de `ComanderoTablesScreen`.
3. `components/comandero/ComanderoMobileApp.tsx:793-819` (`navStateRef` + `CapacitorApp.addListener('backButton')`) **no contempla `showMyMovements`**: al pulsar Atrás físico/gestual en Android dentro de `"Mis Ventas"`, el APK ejecuta `setActiveWaiter(null)` y cierra la sesión del mesero en lugar de volver a Mesas.
4. **Protección de escritorio:** `PosAppShell.tsx:9370-9380` reutiliza `ComanderoMyMovementsModal` en `COMANDERO_PC` sin prop de variante; por tanto, el modo por defecto del componente **debe seguir siendo `'modal'`** para no alterar escritorio ni tocar `PosAppShell.tsx`.

---

### 1.2. Lista Cerrada de Archivos a Tocar (Mínimo Indispensable — 5 archivos + 1 test)

1. **`[MODIFICAR]` `lib/comanderoLanClient.ts`**
   - En `sendComanderoOpSmart` (líneas `756-778`): aceptar/normalizar identidad de actor en `bodyObj` asegurando que si `payload.cajero_nombre` o `payload.mesero_nombre` vienen definidos, **ambos** (`cajero_nombre` y `mesero_nombre`) viajen poblados y recortados (`trim()`) tanto hacia `POST :4545/lan/action` como hacia `POST /api/pos/comandero-bridge`. Prohibido tocar endpoints de periféricos o estado LAN.
2. **`[MODIFICAR]` `components/comandero/ComanderoMobileApp.tsx`**
   - Crear helper puro local `buildWaiterActorPayload(waiterName: string)` que retorne `{ cajero_nombre: waiterName, mesero_nombre: waiterName, usuario: waiterName }`, capturando `const waiterSnapshot = activeWaiter.nombre_cajero` sincrónicamente antes de cada `runQueuedOrderMutation` e inyectándolo en las **9 mutaciones**: `addProductDirect` (consolidación e inserción), `handleApplyMenuDiaSurcharge`, `handleAddGroupItems` (consolidación e inserción), `handleUpdateGroupItem`, `handleChangeQty`, `handleUpdateNote`, `handleUpdateOrderNote`, `handleRemoveItem` y `handleSendComanda` (promoción de grupos + `ENVIAR_COMANDA`).
   - En `handleOpenMesa` (`921-929`) y `handleCreateParaLlevar` (`986-992`): poblar `creadoPorUsuario: waiterSnapshot`, `cajaId: lanConfig.boundCajaId || null`, `comanderaOrigenId: lanConfig.boundCajaId || null`, `comanderaOrigenNombre: lanConfig.boundCajaNombre || null` en el estado optimista inicial.
   - En `onSelectWaiter` (`2614-2620`) y listener `CapacitorApp.addListener('backButton')` (`793-819`): limpiar `setExplicitForeignPreviewOrderId(null)` al cambiar/cerrar mesero o salir de orden ajena; registrar `showMyMovements` como primera prioridad en `navStateRef` / `backButton` (`if (cur.showMyMovements) { setShowMyMovements(false); return; }`).
   - Paridad `WP-UX-OPS-FLOW-01`: retirar `onManageManualTableState` de `<ComanderoTablesScreen />` (`2691`) y retirar el render activo de `<PosTableManualStateModal />` en Android (`2760-2796`).
   - Vista nativa `"Mis Ventas"`: cuando `showMyMovements && activeWaiter`, renderizar `<ComanderoMyMovementsModal presentation="fullscreen" ... />` como pantalla principal exclusiva del router móvil (en lugar del overlay flotante de `2798-2815`).
3. **`[MODIFICAR]` `components/comandero/ComanderoTablesScreen.tsx`**
   - Ocultar el botón `"Estado"` en tarjetas de mesas libres (`734-745`) cuando `!onManageManualTableState`.
   - Cuando una mesa tiene `estado_manual` activo y `!onManageManualTableState` (`148-155`, `716-729`), bloquear clic de edición manual y mostrar etiqueta informativa de solo lectura (`"Gestionado en Caja"`), idéntico a `COMANDERO_PC`.
4. **`[MODIFICAR]` `components/comandero/ComanderoOrderScreen.tsx`**
   - En el header de ticket (`480-490`): reemplazar el botón destructivo `onSwitchWaiter` por un chip informativo estático del mesero activo/titular (cero botón `Asignar Personal` ni cierre accidental de sesión dentro del pedido).
   - Renombrar `"Prefactura"` → `"Precuenta"` (`802`, `1429`) e `"Imprimir Prefactura"` → `"Imprimir Precuenta"` (`830`).
5. **`[MODIFICAR]` `components/comandero/ComanderoMyMovementsModal.tsx`**
   - Agregar prop opcional `presentation?: 'modal' | 'fullscreen'` con valor por defecto `'modal'` (preserva `COMANDERO_PC` en `PosAppShell.tsx:9370` con **0 cambios**).
   - Cuando `presentation === 'fullscreen'`: renderizar contenedor raíz de pantalla completa nativa (`w-full h-dvh-safe flex flex-col overflow-hidden safe-area-pb`, sin backdrop negro ni `max-h-[90dvh]`), cabecera superior con botón `←` (`ArrowLeft`, `aria-label="Volver a mesas"`) + título `"Mis Ventas"` + botón refrescar, y cuerpo único desplazable con **`flex-1 min-h-0 overflow-y-auto`** cumpliendo la regla estricta de layout y scroll.
6. **`[NUEVO]` `tests/wpApkOwnershipAndUiParity.test.ts`**
   - Suite unitaria cubriendo: inyección obligatoria de `cajero_nombre` + `mesero_nombre` en todas las acciones del Comandero Android (especialmente `ACTUALIZAR_ITEM_GRUPO_ORDEN` y `APLICAR_RECARGO_MENU_DIA` de Menú del Día), limpieza de `explicitForeignPreviewOrderId` al cambiar mesero, paridad `canManageManualTableState === false` / `canAssignStaffToOrder === false` / etiqueta `Precuenta`, y modo `presentation="fullscreen"` vs default `'modal'`.

---

### 1.3. Matriz de Riesgo y Prueba de No-Regresión (Paquete 1)

| Módulo / Flujo / Periférico | ¿Se toca? | Riesgo | Prueba técnica de No-Regresión |
| :--- | :---: | :---: | :--- |
| `src-tauri/src/*.rs` (`main.rs`, `winspool_native.rs`, `local_db.rs`) | **NO** | Nulo | Binario Rust y endpoints `:4545` intactos; el fix corrige el payload que envía Android para cumplir el contrato existente de `main.rs:7961`. |
| `PosAppShell.tsx` (Caja Principal, Auxiliar, `COMANDERO_PC`) | **NO** | Nulo | `0` líneas tocadas en `PosAppShell.tsx`; `ComanderoMyMovementsModal` conserva `presentation = 'modal'` por defecto. |
| Corte X/Z, `F12` Cobrar, Impoconsumo 8%, Subcuentas, Outbox | **NO** | Nulo | Ningún motor financiero (`posCashCloseCore`, `posSplitBillingEngine`, `posOutboxSyncEngine`, `impoconsumoCalculator`) se importa ni altera. |
| Auto-reconexión (`WP-AUTO-RECONNECT-FIX-01`) | **NO** | Nulo | `fetchComanderoStateSmart`, circuit breaker LAN y `posAutoReconnectCycle` no cambian su máquina de estados. |
| `pos_dispositivos`, `pendingPeripheralSync`, impresoras locales | **NO** | Nulo | Paquete 1 no toca impresión ni lee/escribe tablas o endpoints de periféricos. |
| Migraciones SQL (`supabase/migrations/*`) | **NO (`0-SQL`)** | Nulo | Sin cambios de esquema ni RPCs. |

---

### 1.4. Gates de Validación Obligatorios para Helium Medium (Paquete 1)

1. **Gate de Zona Congelada (`git status` / `git diff`):**
   - `git diff --check` (0 errores de whitespace/conflictos).
   - Verificar con `git status --short` que **únicamente** aparezcan los 6 archivos de la lista cerrada `1.2` y **ninguno** de la Zona Congelada.
2. **Gate de Tipado Estricto:**
   - `npx tsc --noEmit` (`0` errores TypeScript).
3. **Gate de Suites Unitarias (nuevas + regresión existente):**
   - `npx vitest run tests/wpApkOwnershipAndUiParity.test.ts tests/comanderoOwnershipAndFilters.test.ts tests/comanderoMovementsAndWaiterSwitch.test.ts tests/comandero-lan-client.test.ts tests/comandero-zero-bounce-stress.test.ts tests/comanderoAdminAuthAndPrecuenta.test.ts tests/posTicketVisibilityAndReadOnly.test.ts tests/posUxOpsFlow01.test.ts tests/posEndToEndEcosystemParity.test.ts tests/posComanderoPoisonSyncAndUx.test.ts tests/posAutoReconnectCycle.test.ts`
   - `npm run test:unit` (suite completa en verde).
4. **Gate de Compilación APK Android:**
   - `npm run comandero:build:ui` (y `npm run comandero:build:apk` si el SDK Android local está disponible en el entorno).

---

## PAQUETE 2: `WP-APK-PRINT-PARITY-01` (Impresión Móvil Wi-Fi LAN + Datos Móviles)

### Objetivo Funcional
Garantizar que cualquier Comandera Android imprima **Comandas** y **Precuentas** tanto en **(a) Wi-Fi local (`:4545`)** como en **(b) Datos Móviles 4G/5G (`pos_cola_impresion` consumida por Caja Principal)** respetando exactamente las impresoras `impresora_comandas_id` e `impresora_recibos_id` asignadas o retiradas en `/admin-pos` o Caja Principal, con formato al ancho de papel real (`58mm`/`80mm`), cero doble impresión y sincronía bidireccional intacta de tickets.

---

### 2.1. Verificación de Asignación de Impresoras (`/admin-pos` y Caja Principal) y Causa Raíz Exacta (`archivo + línea`)

#### A. Verificación del flujo actual de asignación/retiro de impresoras en `pos_cajas` (Funciona — NO TOCAR)
- Tanto `/admin-pos` como Ajustes de Caja Principal montan `components/admin-pos/AdminDispositivosCocinaTab.tsx:511-579, 895-1007`, invocando `saveCajaPrinterAssignmentDual` (`lib/posPeripheralManager.ts:313-392`).
- Este flujo actualiza `pos_cajas.impresora_comandas_id` y `pos_cajas.impresora_recibos_id` vía `PUT /api/admin-pos/cajas` (`action: 'ASSIGN_PERIPHERALS'`, `app/api/admin-pos/cajas/route.ts:193-220`, que bloquea `monedero_dispositivo_id` en `COMANDERO_SALON` e incrementa `catalogVersion` con `bumpPosCatalogVersion`) y espeja en caliente a `:4545` vía `POST /lan/peripherals` (`op: 'ASSIGN_CAJA'`).

#### B. Causas raíz exactas que impiden paridad total de impresión móvil hoy

1. **Causa Raíz P2-1 (CRÍTICA — En Datos Móviles, Caja Principal sobrescribe la impresora de `PRECUENTA` asignada al celular):**
   - **Archivo + línea:** `lib/posHardwareBridge.ts:1397-1418` (`executeClaimedRemotePrintJob`).
   - **Detalle:** Cuando el celular está en Datos Móviles, `app/api/pos/comandero-bridge/route.ts` (`IMPRIMIR_PRECUENTA` en `1140-1174` o `ENCOLAR_IMPRESION_COMANDA` en `1640-1673`) resuelve `terminal.impresora_recibos_id` de esa comandera Android y guarda su `direccion` en `pos_cola_impresion.printer_ip`. Pero cuando Caja Principal reclama el trabajo y ejecuta `executeClaimedRemotePrintJob(job, ctx)`, en `lib/posHardwareBridge.ts:1397-1413` entra a `if (classified.kind === 'PRECUENTA')` y **sobrescribe incondicionalmente `targetPrinter`** usando `resolvePrinterForAction({ purpose: 'PRECUENTA', currentCaja: principalCaja, ... })`. Resultado: si la Comandera Android tenía asignada otra impresora de recibos (ej. Barra / Piso 2 / Caja Auxiliar USB o TCP), Caja Principal ignora `job.printer_ip` e imprime siempre en la impresora de Caja Principal, además de no pasar `targetLanHost` ni `anchoTicketMm` del dispositivo resuelto a `sendRawTicketOutput` (`lib/posHardwareBridge.ts:1449-1452`).

2. **Causa Raíz P2-2 (CRÍTICA — `'usb:default'` desde Android contamina tanto `:4545/lan/print` como `ENCOLAR_IMPRESION_COMANDA` en la nube cuando la comandera no tiene impresora en caché o fue desasignada):**
   - **Archivos + líneas:** `components/comandero/ComanderoMobileApp.tsx:2120-2133` (`handleSendComanda`), `2220-2289` (`handlePrintPrecuenta`), `2415-2430` (`handleTestPrintTerminal`), y `app/api/pos/comandero-bridge/route.ts:580-597, 1655-1660`.
   - **Detalle:**
     - Cuando `impresora_comandas_id` o `impresora_recibos_id` está en `null` (o `dispositivos` aún no hidrató), `resolvePrinterForAction` (`lib/posPeripheralManager.ts:154-166`) cae al fallback `'127.0.0.1:9100'` → `'usb:default'`.
     - En **Wi-Fi LAN (`POST :4545/lan/print`)**, `ComanderoMobileApp.tsx:2128` envía `printer_ip: 'usb:default'`. En `src-tauri/src/main.rs:11653-11657` (`resolve_lan_print_target_printer`, congelado), `"usb:default"` no está vacío ni es `"127.0.0.1:9100"`, por lo que Rust imprime la **comanda de cocina** en la impresora USB predeterminada de Windows de Caja Principal en vez de usar el fallback de cocina/configuración de Caja Principal (que se activa cuando `printer_ip` es `""`).
     - En **Datos Móviles (`ENCOLAR_IMPRESION_COMANDA`)**, `app/api/pos/comandero-bridge/route.ts:1656-1659` evalúa `printer_ip && String(printer_ip).trim() ? { printerIp } : await resolveTerminalPrinterRoute(purposeForJob)`. Como `'usb:default'` es *truthy*, **omite `resolveTerminalPrinterRoute`** en Supabase y encola `'usb:default'`, ignorando la impresora asignada a esa comandera en `pos_cajas`.
     - Adicionalmente, en `app/api/pos/comandero-bridge/route.ts:582` (`resolveTerminalPrinterRoute` para `purpose === 'COMANDA'`), `candidateIds` incluye `[terminal!.impresora_comandas_id, terminal!.impresora_recibos_id]`: si el administrador **quitó** `impresora_comandas_id` (`null`) pero dejó `impresora_recibos_id`, el bridge desvía erróneamente las comandas de cocina hacia la impresora de recibos antes de buscar la impresora global `COMANDAS_COCINA` / `AMBOS` (divergiendo de `resolvePrinterForAction` en `lib/posPeripheralManager.ts:99-111`).

3. **Causa Raíz P2-3 (Sincronización en vivo de reasignación de impresoras por LAN y ruteo/ancho de papel en `ComanderoMobileApp.tsx`):**
   - **Archivo + línea:** `components/comandero/ComanderoMobileApp.tsx:516-527` (`LAN_WAIT`), `2100-2133` (`handleSendComanda`) y `2223-2299` (`handlePrintPrecuenta`).
   - **Detalle:**
     - En `ComanderoMobileApp.tsx:516-527`, el long-polling `/lan/wait-change` (`source: 'LAN_WAIT'`) recibe `cajasCatalogo` y `dispositivos` actualizados desde `:4545` cuando Caja Principal reasigna impresoras en modo LAN offline, pero `extraStatePatch` solo guarda `{ lanVersion, syncedAt }` y **descarta `cajasCatalogo` y `dispositivos`**, dejando al celular con la impresora vieja.
     - `handleSendComanda` (`2100`) y `handlePrintPrecuenta` (`2236`) llaman `formatThermalTicket(...)` sin pasar `{ ...DEFAULT_ELIANA_POS_CONFIG, anchoTicketMm: resolvedPrinter.anchoPapel }` (y `comandero-bridge/route.ts:1129` formatea precuenta fija a 58mm sin leer `ancho_papel` de la impresora resuelta), truncando tirillas de 80mm a 32 columnas.
     - En `handlePrintPrecuenta` (`2223` y `2280-2289`): si `isLanCurrentlyIsolated()` está activo (ej. router con AP isolation o transición a 4G), disparar `lanOnly: true` primero añade latencia innecesaria; y si `IMPRIMIR_PRECUENTA` entró por LAN pero el print directo falló, el fallback de la línea `2281` no pasaba `overrideHostIp: resolvedPrinter.targetLanHost`.

4. **Causa Raíz P2-4 (Trabajos en `pos_cola_impresion` retenidos cuando Caja Principal está minimizada en `ElianaDesktopHub`):**
   - **Archivo + línea:** `pos-desktop/main.tsx:449`.
   - **Detalle:** `pollPrincipalKeepalive` en `pos-desktop/main.tsx:506-543` ya tiene implementado el consumidor `executeClaimedRemotePrintJob` para imprimir comandas/precuentas remotas mientras el cajero está en el Hub principal, pero la URL de la línea `449` (`/api/pos?...&scope=live&device_id=...`) **omite `&claim_print=1`**, por lo que `app/api/pos/route.ts:957` nunca reclama `pos_cola_impresion` hasta que el usuario reabre `PosAppShell`.

---

### 2.2. Justificación Obligatoria de Impacto en `lib/posHardwareBridge.ts` (y Confirmación de `0` Cambios en `PosAppShell.tsx`)

- **`components/pos/PosAppShell.tsx`:** **NO SE TOCA (`0` líneas modificadas).** Su consumidor en `PosAppShell.tsx:1495-1527` ya pasa `{ cajasCatalogo, dispositivos, posConfig }` a `executeClaimedRemotePrintJob(job, ctx)` y funciona sin cambios.
- **¿Por qué es indispensable tocar `lib/posHardwareBridge.ts` (`executeClaimedRemotePrintJob`, líneas `1395-1455`)?**
  Porque `executeClaimedRemotePrintJob` es la **única función** que ejecuta los trabajos remotos reclamados de `pos_cola_impresion` en Caja Principal, y hoy sus líneas `1397-1413` sobrescriben `job.printer_ip` con la impresora de `principalCaja` para todo `PRECUENTA`, haciendo físicamente imposible que una `PRECUENTA` enviada por Datos Móviles salga por la `impresora_recibos_id` propia asignada a esa Comandera Android.
- **Demostración de aislamiento estricto y `0` impacto en Cajas/Comanderas PC/Impresoras locales:**
  1. `executeClaimedRemotePrintJob` **solo** se ejecuta para filas reclamadas de `pos_cola_impresion` (encoladas por `comandero-bridge` de Comanderas móviles). **Jamás** es llamada por impresiones locales de Caja Principal, Cajas Auxiliares, Comanderas PC, facturas `F12`, apertura de cajón `F10` ni Corte X/Z (que usan `printThermalTicket` / `sendRawTicketOutput` directo).
  2. La regla nueva es estrictamente aditiva: para `PRECUENTA`, **solo** conserva `job.printer_ip` cuando `job.printer_ip` viene explícito, no es un placeholder genérico (`'127.0.0.1:9100'`, `'localhost:9100'`, `'usb:default'`) y en `ctx?.dispositivos` **no** corresponde a un periférico exclusivo de `COMANDAS_COCINA`. En cualquier otro caso (sin impresora asignada al móvil o placeholder), ejecuta exactamente el mismo fallback actual hacia `principalCaja`.
  3. Si `targetPrinter` coincide con un dispositivo activo en `ctx?.dispositivos`, propaga `anchoTicketMm: matchedDisp.ancho_papel` y (solo si es USB alojada en otra caja distinta a `principalCaja`) `targetLanHost` hacia `sendRawTicketOutput`, sin alterar `pos_dispositivos` ni `winspool_native.rs`.

---

### 2.3. Lista Cerrada de Archivos a Tocar (Mínimo Indispensable — 4 archivos + 1 test)

1. **`[MODIFICAR]` `lib/posHardwareBridge.ts`**
   - Únicamente dentro de `executeClaimedRemotePrintJob` (`1395-1455`):
     - Crear helper puro exportable `resolveRemoteJobPrinterExecution(job, classified, ctx)` (testeable unitariamente) que:
       - Para `PRECUENTA`: respete `job.printer_ip` si es una dirección específica válida (no vacía, no `'127.0.0.1:9100'`, no `'localhost:9100'`, no `'usb:default'`) y no pertenece a una impresora con `rol_uso === 'COMANDAS_COCINA'`; de lo contrario, mantenga el fallback exacto a `principalCaja`.
       - Para `COMANDA`: mantenga la resolución actual (`job.printer_ip` específico o fallback `COMANDA` en `ctx.dispositivos`).
       - Busque el dispositivo coincidente en `ctx?.dispositivos` para derivar `anchoTicketMm` (`58` | `80`) y `targetLanHost` cuando la impresora USB pertenezca a otro host LAN activo, pasándolos a `sendRawTicketOutput`.
2. **`[MODIFICAR]` `app/api/pos/comandero-bridge/route.ts`**
   - En `resolveTerminalPrinterRoute` (`563-601`):
     - Retornar también `anchoPapel: 58 | 80` del dispositivo resuelto (`Number(d.ancho_papel) === 58 ? 58 : 80`).
     - Para `purpose === 'COMANDA'`: usar `candidateIds = [terminal!.impresora_comandas_id]` (sin caer a `terminal!.impresora_recibos_id` cuando comandas fue desasignada), pasando luego al fallback de dispositivos activos con `rol_uso IN ('COMANDAS_COCINA', 'AMBOS')`, idéntico a `resolvePrinterForAction('COMANDA')` en `lib/posPeripheralManager.ts:99-111`.
     - Para `purpose === 'PRECUENTA'`: mantener `candidateIds = [terminal!.impresora_recibos_id]` (con filtro `rol_uso !== 'COMANDAS_COCINA'`) y fallback a la impresora de recibos de Caja Principal (`RECIBOS_CAJA` / `AMBOS`).
   - En `IMPRIMIR_PRECUENTA` (`1125-1174`): resolver `precuentaRoute = await resolveTerminalPrinterRoute('PRECUENTA')` **antes** de `formatThermalTicket` para formatear `ticketContent` con `anchoTicketMm: precuentaRoute.anchoPapel`.
   - En `ENCOLAR_IMPRESION_COMANDA` (`1655-1662`): tratar `printer_ip` vacío, `'usb:default'`, `'127.0.0.1:9100'` o `'localhost:9100'` como **no especificado**, forzando siempre `await resolveTerminalPrinterRoute(purposeForJob)` desde `pos_cajas` / `pos_dispositivos` en Supabase.
3. **`[MODIFICAR]` `components/comandero/ComanderoMobileApp.tsx`**
   - En `LAN_WAIT` (`523-526`): actualizar `extraStatePatch` para fusionar `cajasCatalogo: res.state.cajasCatalogo || prev.cajasCatalogo`, `dispositivos: res.state.dispositivos || prev.dispositivos` e `idMap`, de modo que cualquier cambio de impresora en Caja Principal o `/admin-pos` se refleje al instante en Wi-Fi LAN.
   - Añadir helper puro ` resolveMobileEffectivePrinterRoute(purpose: 'COMANDA' | 'PRECUENTA' | 'TEST')` sobre `resolvePrinterForAction`:
     - Si el dispositivo resuelto proviene de `asignada_caja`, `rol_estacion` o `fallback_principal` real (distinto al fallback sintético `'127.0.0.1:9100'`/`'usb:default'` cuando `dispositivos` no tiene match), entrega `{ printerIp: route.direccion, targetLanHost: route.targetLanHost, anchoPapel: route.anchoPapel }`.
     - Si cayó al fallback sintético (`source === 'fallback_config'`), entrega `printerIp: ''` (cadena vacía) para que en Wi-Fi LAN `:4545` resuelva su `default_printer_ip` real y en Datos Móviles `comandero-bridge` resuelva `resolveTerminalPrinterRoute` en Supabase, **nunca** enviando `'usb:default'` a ciegas.
   - Aplicar `anchoTicketMm: route.anchoPapel` en `formatThermalTicket` de `handleSendComanda` (`2100`), `handlePrintPrecuenta` (`2236`) y `handleTestPrintTerminal` (`2415`).
   - En `handlePrintPrecuenta` (`2223-2290`): omitir el intento `lanOnly: true` cuando `isLanCurrentlyIsolated()` sea `true`, y en el fallback de `2281` propagar `overrideHostIp: resolvedPrinter.targetLanHost || undefined` manteniendo `jobKey` determinístico (`precuenta-${resolvedId}-${bucket15s}`) para `0` doble impresión entre LAN y `pos_cola_impresion`.
4. **`[MODIFICAR]` `pos-desktop/main.tsx`**
   - En `pollPrincipalKeepalive` (`449`, ejecutado exclusivamente cuando `terminalBinding.rolTerminal === 'PRINCIPAL'` y la vista está en `HUB`): añadir `&claim_print=1` al query string de `/api/pos` para activar el consumidor `impresionesRemotasPendientes` ya existente en `pos-desktop/main.tsx:506-543`.
5. **`[NUEVO]` `tests/wpApkPrintParityLanAndCloud.test.ts`**
   - Suite unitaria cubriendo:
     1. Wi-Fi LAN: `COMANDA` y `PRECUENTA` usan la impresora asignada a la comandera Android (`impresora_comandas_id` / `impresora_recibos_id`), incluyendo `overrideHostIp` si es USB en host secundario y `printerIp: ''` cuando se retira la asignación (sin contaminar con `'usb:default'`).
     2. Datos Móviles (4G/5G): `comandero-bridge` ignora `'usb:default'` entrante, resuelve `impresora_comandas_id` (sin desviarse a recibos al desasignar cocina) e `impresora_recibos_id`, y `resolveRemoteJobPrinterExecution` en Caja Principal respeta la `printer_ip` de `PRECUENTA` asignada a ese celular (y cae a Caja Principal solo si no tiene asignada o era de cocina).
     3. Idempotencia `job_key` (0 duplicados en transición Wi-Fi ↔ 4G) e invariante de **0 escrituras** del APK sobre `pos_dispositivos` / `pendingPeripheralSync` / `:4545/lan/peripherals`.

---

### 2.4. Matriz de Riesgo y Prueba de No-Regresión (Paquete 2)

| Módulo / Flujo / Periférico | ¿Se toca? | Riesgo | Prueba técnica de No-Regresión |
| :--- | :---: | :---: | :--- |
| `src-tauri/src/main.rs`, `winspool_native.rs`, `local_db.rs` | **NO** | Nulo | `:4545/lan/print`, deduplicador `PrintJobDedupCache` y cola WinSpool/TCP permanecen 100% intactos. |
| `components/pos/PosAppShell.tsx` | **NO** | Nulo | `0` líneas editadas en `PosAppShell.tsx`; ni `F12` Cobrar, ni `COMANDERO_PC`, ni Cajas Auxiliares cambian. |
| Impresión local de Caja Principal, Auxiliares y `COMANDERO_PC` | **NO** | Nulo | `printThermalTicket`, `sendRawTicketOutput`, `openCashDrawer` y `resolvePrinterForAction` no cambian su firma ni su lógica; solo cambia `executeClaimedRemotePrintJob` (exclusivo de `pos_cola_impresion`). |
| `pos_dispositivos` / `pendingPeripheralSync` / `:4545` state | **NO** | Nulo | El APK solo lee `cajasCatalogo` y `dispositivos`; ninguna función móvil llama `POST /lan/peripherals` ni endpoints admin. |
| Sincronía bidireccional de tickets (Móvil ↔ Principal ↔ Aux ↔ PC) | **NO** | Muy bajo | `IMPRIMIR_PRECUENTA` y `ENVIAR_COMANDA` mantienen intacta la mutación de estado (`PRECUENTA` / `COMANDADO`) en `:4545` y Supabase. |
| Auto-reconexión (`WP-AUTO-RECONNECT-FIX-01`) | **NO** | Nulo | No se modifica la política de aislamiento/recuperación de `lib/comanderoLanClient.ts` ni `lib/posLanRouting.ts`. |
| Migraciones SQL (`supabase/migrations/*`) | **NO (`0-SQL`)** | Nulo | `pos_cola_impresion` y `rpc_reclamar_impresiones_pendientes` ya soportan `printer_ip`, `estacion` y `job_key`. |

---

### 2.5. Gates de Validación Obligatorios para Helium Medium (Paquete 2)

1. **Gate de Zona Congelada e Invariante Read-Only de Periféricos en APK:**
   - `git diff --check` (`0` errores).
   - Verificar con `git status --short` que **únicamente** figuren los 5 archivos de la lista cerrada `2.3` y **ningún** archivo congelado (`src-tauri/*`, `PosAppShell.tsx`, `lib/posLanRouting.ts`, `supabase/migrations/*`, etc.).
   - Verificación estática: confirmar `0` ocurrencias de `/lan/peripherals`, `/api/admin-pos/dispositivos` o `pendingPeripheralSync` en `components/comandero/*` y `lib/comanderoLanClient.ts`.
2. **Gate de Tipado Estricto:**
   - `npx tsc --noEmit` (`0` errores TypeScript).
3. **Gate de Suites Unitarias (nuevas + paridad/impresión/reconexión existentes):**
   - `npx vitest run tests/wpApkPrintParityLanAndCloud.test.ts tests/pos-precuenta-routing.test.ts tests/pos-comandero-printers-v2-3-5.test.ts tests/posPrinterDeduplicatorAndSync.test.ts tests/comandero-lan-client.test.ts tests/comanderoAdminAuthAndPrecuenta.test.ts tests/posEndToEndEcosystemParity.test.ts tests/posComanderoPoisonSyncAndUx.test.ts tests/posAutoReconnectCycle.test.ts`
   - `npm run test:unit` (suite completa en verde).
4. **Gate de Compilación Multi-Target (Web Bridge + Desktop UI + APK UI):**
   - `npm run build` (valida `/api/pos/comandero-bridge` en Next.js/Vercel).
   - `npm run pos:build:ui` (valida `pos-desktop/main.tsx` + `lib/posHardwareBridge.ts`).
   - `npm run comandero:build:ui` (y `npm run comandero:build:apk` para empaquetar el APK Android).

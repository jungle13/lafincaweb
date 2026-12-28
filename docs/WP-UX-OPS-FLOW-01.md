# Plan de Acción Quirúrgico: `WP-UX-OPS-FLOW-01`

> **Objetivo:** Ejecutar en etapas atómicas de **1–2 archivos** (optimizadas para **Helium Medium**, aislando `PosAppShell.tsx` en su propia etapa) las 4 mejoras operativas de flujo UX: (1) Acciones de Mesa completas en `COMANDERO` sin `Asignar Personal` y eliminación de la redundancia `Mover a otra Mesa`; (2) eliminación del badge falso `LAN OFFLINE` en `Mis Ventas y Comandas`; (3) cobro e impresión + apertura de cajón en **1 solo paso** (`F12` total y parcial); y (4) filtro transversal de Caja, simplificación de opciones y vista previa térmica exacta `32ch`/`42ch` en `IMPRIMIR REPORTE DE VENTAS`.
> **Restricciones innegociables:**
> - **100% finales de línea `LF` (`\n`)** en todo archivo creado o editado (`git diff --check` limpio, `0` bytes `CRLF`).
> - **0 migraciones SQL** · **0 imports `next/*`** en `lib/`, `components/`, `hooks/` o `pos-desktop/`.
> - **Preservar intacto `WP-CLOUD-OPT-01..02`** (cadencias de polling `30 s` activo / `180 s` idle, validación ETag/`304` y `0` timers adicionales cuando la terminal está `En línea`).
> - **Compilación final:** Ejecutar `npm run pos:build` **una sola vez al final** tras superar todas las compuertas (**NO** ejecutar `npm run comandero:build:apk` ni `git push`).
> - **Regla de salida por etapa para Helium Medium:** Al cerrar cada etapa, responder en el chat en **máximo 5 líneas** (archivos tocados, comando de validación corrido y estado).

---

## Diagnóstico Técnico Consolidado (Auditoría Solo Lectura)

### 1. Acciones de Mesa en `COMANDERO` y Auditoría `Cambiar Mesa` vs `Mover a otra Mesa`
- **Confirmación de redundancia 100%:**
  - `Cambiar Mesa` / `Asignar Mesa` (`ALT+S` → `openAsignarMesaModal` → `handleAsignarMesaSeleccionada` en `hooks/pos/usePosOrderMutations.ts` L3257–L3339) y `Mover a otra Mesa` (`ALT+V` → `PosTableTransferModal` pestaña `'MOVER'` → `handleMoverMesa` en L3710–L3788) ejecutan **exactamente la misma operación**: validan mesa libre, aplican `moveOrChangeOptimisticOrderChannel` con `canalVenta: 'SALON_MESA'`, actualizan `intentStoreRef` liberando la mesa previa y despachan `executePosAction('CAMBIAR_CANAL_ORDEN', { orden_id, canal_venta: 'SALON_MESA', mesa_numero })`.
  - **Acción:** Eliminar `Mover a otra Mesa` (`ALT+V`, ítem `'MOVER_MESA'` en `PosAppShell.tsx`, atajo `Alt+V` en `usePosKeyboardNavigation.ts` y pestaña `'MOVER'` en `PosTableTransferModal.tsx`), dejando únicamente `Asignar Mesa` (cuando `!ordenActiva.mesa_numero`) / `Cambiar Mesa` (cuando `Boolean(ordenActiva.mesa_numero)`) en `ALT+S` (enriqueciendo `handleAsignarMesaSeleccionada` con `mesa_id` y liberación de `getOrdenMesaNumeros` para cubrir también tickets con mesas unidas) y `Unir Mesa` en `ALT+U`.
- **Bloqueo multicapa actual en `COMANDERO`:**
  - **UI (`PosAppShell.tsx` L6934, L6967, L7038, L7094 + `usePosKeyboardNavigation.ts` L615–L665):** `!isComanderoMode` oculta `Asignar/Cambiar Mesa`, `Unir Mesa` y `Desasignar Mesa`, mientras que `Asignar Personal` (`ALT+M` y botón móvil `Mesero`) sigue visible y activo en `COMANDERO`.
  - **Capacidades y Backend/LAN (`lib/posTerminalCapabilities.ts` L200, `lib/posMultiTerminal.ts` L24–L27, `app/api/pos/route.ts` L1828–L1855, `app/api/pos/comandero-bridge/route.ts` L1273–L1294, `src-tauri/src/main.rs` L7817–L7821):** `CAMBIAR_CANAL_ORDEN`, `UNIR_MESAS` y `UNIR_MESA_CONTIGUA` están en `COMANDERO_FORBIDDEN_ACTIONS` (`403 COMANDERO_FORBIDDEN`). Deben pasar a `COMANDERO_OWNED_MUTATION_ACTIONS` (permitidos en `COMANDERO` **solo sobre tickets propios** del mesero autenticado, bloqueados con `FOREIGN_ORDER_READONLY` en tickets/mesas ajenos), mientras `ASIGNAR_MESERO_ORDEN` **permanece prohibido** en las 3 capas.

### 2. Causa Raíz del Badge Falso `LAN OFFLINE` en `Mis Ventas y Comandas`
- **Causa exacta (doble fallo encadenado):**
  1. En `components/pos/PosAppShell.tsx` (L9139–L9146), `<ComanderoMyMovementsModal />` se monta sin `cloudUrl`, `isOnline` ni `lanConnected`, y `ComanderoMyMovementsModal.tsx` (L200–L211) hace `fetch('/api/pos/mis-movimientos?...')` crudo con URL relativa `""`. En Desktop Tauri (`http://tauri.localhost`), ese `fetch` golpea al origen estático local `http://tauri.localhost/api/pos/mis-movimientos` (sin `getApiBaseUrl()`, sin JWT Desktop y sin `invokeDesktopHttpProxy`), falla, cae al `catch` (L236 → `applyLocalSnapshot()` → `setUsingLocalFallback(true)`) y pinta el badge `LAN Offline` (`LAN OFFLINE` por `uppercase` en L345) aunque `isOnline === true` y `effectiveLanHost === ""`.
  2. Además, en `app/api/pos/mis-movimientos/route.ts` (L34), la condición `if (authCookie || (bearer && !devId))` **omite `verifyAuthToken(bearer)`** cuando `posFetch` envía simultáneamente `Authorization: Bearer <desktopJwt>` y `X-Eliana-Device-Id`, haciendo caer la petición al validador de `device_token_hash` y devolviendo `401 No autorizado`.

### 3. Cobro en 1 Solo Paso (`F12` — Cobro Total y Cobro Parcial)
- En `components/pos/PosCheckoutModal.tsx` (L508, L1331–L1338, L2760–L2809), `handlePrimaryRightAction` impone una compuerta de 2 clics cuando hay efectivo (`if (hayEfectivoSaldo && !drawerStepReady) { await openCashDrawer(); setDrawerStepReady(true); return; }`), cambiando el botón a `'Confirmar Pago e Imprimir Ticket (Enter)'` y obligando a un segundo clic/`Enter` para facturar e imprimir.
- Además, `PosCheckoutModal.tsx` (L828, L1335) invocaba `openCashDrawer()` sin argumentos (ignorando la impresora/cajón asignada a `boundCaja` vía `resolvePrinterTarget('CAJA')` / `getAccessibleDrawersForTerminal`).
- **Solución:** Eliminar `drawerStepReady` en `PosCheckoutModal.tsx`, añadir guarda anti-rebote `DRAWER_DEDUP_WINDOW_MS = 1500` en `openCashDrawer` (`lib/posHardwareBridge.ts`), y disparar en `executeConfirmarCobro` y `executeConfirmarCobroSubcuenta` (`hooks/pos/usePosOrderMutations.ts`) —en el mismo único clic de confirmación— tanto el pulso único de cajón (si el pago confirmado incluye `EFECTIVO > $0`, simple o mixto) como el único `enqueueThermalPrintJob` de impresión del comprobante (protegido por `PRINT_DEDUP_WINDOW_MS = 10000`).

### 4. Modal `IMPRIMIR REPORTE DE VENTAS` y Desborde `===` en Vista Previa Térmica
- **Filtro de Caja y simplificación:** `PosSalesPrintBuilderModal.tsx` carece de selector de Caja (`DIA_COMPLETO` mezclaba siempre todas las cajas), incluye la opción `Filtrados` en `1. Alcance` y muestra el selector manual `2. Ancho de Papel Térmico` (`58mm`/`80mm`) en vez de tomar automáticamente el `anchoPapel` configurado en la impresora de recibos/perfil de la caja.
- **Causa raíz exacta del desborde derecho de `===` en la vista previa (`32ch`/`42ch`):**
  En `tailwind.config.ts` (L15), `.font-mono` compila a `font-family: var(--font-jetbrains-mono), ui-monospace, SFMono-Regular, monospace`. La variable `--font-jetbrains-mono` solo existe en Next.js (`app/layout.tsx`) y **no está definida** en el bundle Desktop Vite (`pos-desktop/index.html` / `desktop.css`). Por especificación CSS (*Invalid At Computed-Value Time — IACVT*), toda la regla `font-family` se invalida en WebView2 y el `<pre>` hereda la fuente proporcional `"Inter", "Segoe UI", sans-serif` de `.eliana-pos-editorial`, donde `1ch` mide el ancho de `'0'` (`~6.2px`) pero cada `'='` mide `~7.8px` (`+26%`), provocando que 32 o 42 signos `=` desborden el contenedor `width: 32ch` / `42ch`.

---

## Resumen de Etapas y Archivos (1–2 Archivos por Etapa · `PosAppShell.tsx` Aislado)

| Etapa | Acción | Archivo(s) (máx. 2) | Propósito |
| :---: | :--- | :--- | :--- |
| **1** | `[MODIFICAR]` | `lib/posTerminalCapabilities.ts`<br>`lib/posMultiTerminal.ts` | Habilitar capacidades de mesa/domicilio en `COMANDERO` sobre tickets propios (`canTransferOrMergeTables`, `canConvertOrderToDelivery`), apagar `canAssignStaffToOrder` en `COMANDERO` y mover `CAMBIAR_CANAL_ORDEN`/`UNIR_MESAS`/`UNIR_MESA_CONTIGUA` a `COMANDERO_OWNED_MUTATION_ACTIONS` manteniendo `ASIGNAR_MESERO_ORDEN` prohibido. |
| **2** | `[MODIFICAR]` | `app/api/pos/route.ts`<br>`app/api/pos/comandero-bridge/route.ts` | Permitir en Cloud y Bridge las acciones de mesa/cliente/domicilio desde `COMANDERO` validando propiedad estricta del mesero sobre la orden (y sobre la mesa contigua si está ocupada), manteniendo `403 COMANDERO_FORBIDDEN` en `ASIGNAR_MESERO_ORDEN`. |
| **3** | `[MODIFICAR]` | `src-tauri/src/main.rs`<br>`app/api/pos/mis-movimientos/route.ts` | Alinear `LanStore :4545` Rust con propiedad estricta en `CAMBIAR_CANAL_ORDEN`/`UNIR_MESA*` (conservando bloqueo de `ASIGNAR_MESERO_ORDEN`) y corregir validación JWT + `X-Eliana-Device-Id` en `GET /api/pos/mis-movimientos`. |
| **4** | `[MODIFICAR]` | `components/comandero/ComanderoMyMovementsModal.tsx`<br>`components/comandero/ComanderoMobileApp.tsx` | Usar `posFetch` en Desktop/Web para consultar nube real desde `tauri.localhost` y reemplazar `usingLocalFallback` por `dataSource` + `isOnline`/`lanConnected` para no mostrar jamás `LAN OFFLINE` cuando está en línea. |
| **5** | `[MODIFICAR]` | `components/pos/PosTableTransferModal.tsx`<br>`hooks/pos/usePosKeyboardNavigation.ts` | Retirar pestaña redundante `'MOVER'` (`ALT+V`) dejando `PosTableTransferModal` solo para Unir/Separar Mesas Contiguas (`ALT+U`); bloquear `Alt+M` en `COMANDERO` y habilitar `Alt+S`/`Alt+U`/`Alt+Q`/`Alt+D`/`Alt+C` sobre tickets mutables. |
| **6** | `[MODIFICAR]` | `lib/posHardwareBridge.ts`<br>`components/pos/PosCheckoutModal.tsx` | Añadir dedup `1500 ms` anti-doble-apertura en `openCashDrawer`, extender `printSalesReportRawText` con ruta de impresora de caja y eliminar el paso intermedio `drawerStepReady` en `PosCheckoutModal.tsx`. |
| **7** | `[MODIFICAR]` | `hooks/pos/usePosOrderMutations.ts` | Unificar traslado de mesas simples/unidas en `handleAsignarMesaSeleccionada` (`ALT+S`) y disparar en 1 solo paso apertura única de cajón (si hay efectivo `> $0`) + impresión automática en `executeConfirmarCobro` y `executeConfirmarCobroSubcuenta`. |
| **8** | `[MODIFICAR]` | `lib/posSalesReportEngine.ts`<br>`components/pos/PosSalesPrintBuilderModal.tsx` | Filtro transversal de Caja (`Todas las cajas`, `Solo Caja Principal`, caja específica) en los 4 modos, retiro de `Filtrados` y de `2. Ancho de Papel Térmico` (ancho automático de caja) y `<pre>` con stack monoespaciado fijo sin `var()` + `previewText` exacto a `32ch`/`42ch`. |
| **9** | `[MODIFICAR]` | `components/pos/PosSalesHistoryView.tsx`<br>`pos-desktop/desktop.css` | Propagar ancho automático de impresora de caja, ruta de impresora y catálogo de cajas a `PosSalesPrintBuilderModal`, y definir fallback `:root { --font-jetbrains-mono: ... }` en `desktop.css` contra IACVT en WebView2. |
| **10** | `[MODIFICAR]` | `components/pos/PosAppShell.tsx` *(1 archivo aislado)* | Conectar en `ALT+A` y barra móvil `< lg` las acciones de mesa de `COMANDERO` sin `Mover a otra Mesa` ni `Asignar Personal`, pasar `isOnline`/`lanConnected` a `Mis Ventas`, inyectar `openCheckoutCashDrawer` y pasar ancho/ruta de impresora a `F5 Ventas`. |
| **11** | `[MODIFICAR]` | `tests/comanderoOwnershipAndFilters.test.ts`<br>`tests/posTerminalCapabilitiesRbac.test.ts` | Alinear contratos unitarios existentes con las nuevas capacidades de mesa en `COMANDERO` y el bloqueo permanente de `ASIGNAR_MESERO_ORDEN` / `canAssignStaffToOrder`. |
| **12** | `[MODIFICAR]`<br>`[NUEVO]` | `tests/posEndToEndEcosystemParity.test.ts`<br>`tests/posUxOpsFlow01.test.ts` | Alinear matriz E2E de paridad, crear suite integral `WP-UX-OPS-FLOW-01` para los 4 requerimientos y ejecutar todas las compuertas + `npm run pos:build` único final. |

---

## Etapa 1 — Capacidades Declarativas y Reglas Multi-Terminal para `COMANDERO`

- **Archivos a modificar (2):**
  1. `lib/posTerminalCapabilities.ts`
  2. `lib/posMultiTerminal.ts`
- **Cambios quirúrgicos:**
  1. En `lib/posTerminalCapabilities.ts` (0 imports React/`next/*`):
     - Añadir a `EffectivePosPermissions`:
       - `canAssignStaffToOrder: boolean` → `isCashRegister && canMutateActiveTicket` (`true` en `CAJA_PRINCIPAL` y `CAJA_AUXILIAR` cuando el ticket no es Solo Lectura; **siempre `false`** en `COMANDERO_PC` y `COMANDERO_ANDROID`).
       - `canConvertOrderToDelivery: boolean` → `canMutateActiveTicket && habilitaDomicilios` (permite convertir un ticket propio abierto a Domicilio vía `ALT+D`, manteniendo `canManageCounterAndDelivery: isCashRegister && habilitaDomicilios` en `false` para `COMANDERO` respecto al módulo global de despacho/contraentrega).
     - Actualizar `canTransferOrMergeTables` de `isCashRegister` a `canMutateActiveTicket && input.habilitaMesas !== false` (habilitado en Cajas y Comanderos sobre tickets mutables; `false` cuando `isForeignReadOnlyTicket === true`, preservando el invariante `CAJA_PRINCIPAL === CAJA_AUXILIAR`).
  2. En `lib/posMultiTerminal.ts` (0 imports React/`next/*`):
     - En `COMANDERO_FORBIDDEN_ACTIONS`: retirar `'CAMBIAR_CANAL_ORDEN'`, `'UNIR_MESAS'` y `'UNIR_MESA_CONTIGUA'`, **conservando `'ASIGNAR_MESERO_ORDEN'`** bloqueado.
     - En `COMANDERO_OWNED_MUTATION_ACTIONS`: añadir `'CAMBIAR_CANAL_ORDEN'`, `'UNIR_MESAS'`, `'UNIR_MESA_CONTIGUA'`, `'SEPARAR_MESA_CONTIGUA'`, `'ASIGNAR_CLIENTE_ORDEN'` y `'ACTUALIZAR_DATOS_DOMICILIO'`.
- **Validación de etapa:** `npx tsc --noEmit`
- **Instrucción para Helium Medium:** *Al terminar esta etapa, responde en máximo 5 líneas indicando los 2 archivos modificados y el resultado de `npx tsc --noEmit`.*

---

## Etapa 2 — Desbloqueo con Propiedad Estricta en API Cloud `/api/pos` y `/api/pos/comandero-bridge`

- **Archivos a modificar (2):**
  1. `app/api/pos/route.ts`
  2. `app/api/pos/comandero-bridge/route.ts`
- **Cambios quirúrgicos:**
  1. En `app/api/pos/route.ts` (bloque `isComanderoReq` L1828–L1865):
     - Mantener `isComanderoActionAllowed` (que sigue rechazando `ASIGNAR_MESERO_ORDEN` con `403 COMANDERO_FORBIDDEN`).
     - En la verificación `!isPrivilegedActor && COMANDERO_OWNED_MUTATION_ACTIONS.has(action)`:
       - Resolver `targetOrdenId = String(body.orden_id || body.orden_destino_id || itemOrdenIdForCheck || '').trim()` y verificar `isOrderOwnedByWaiter(targetOrd, cajeroNombre, false)`.
       - Si `action === 'UNIR_MESAS'` y existe `body.orden_origen_id`, verificar también que `orden_origen_id` pertenezca al mismo `cajeroNombre` (de lo contrario retornar `403 FOREIGN_ORDER_READONLY`).
       - Si `action === 'UNIR_MESA_CONTIGUA'` y `body.mesa_contigua_numero` tiene una `orden_activa_id` distinta a `orden_id` en estado `ABIERTA`/`PRECUENTA`, verificar igualmente que esa orden vecina pertenezca al mismo `cajeroNombre` antes de fusionar.
  2. En `app/api/pos/comandero-bridge/route.ts` (L1273–L1295):
     - Reemplazar los dos bloques fijos `403 COMANDERO_FORBIDDEN` de `CAMBIAR_CANAL_ORDEN` y `UNIR_MESA_CONTIGUA` (y añadir ramas para `SEPARAR_MESA_CONTIGUA` y `ASIGNAR_CLIENTE_ORDEN`) validando primero `const own = await isSameOwnerOrAdmin(body.orden_id)` (`403 FOREIGN_ORDER_READONLY` si no es propietario):
       - `CAMBIAR_CANAL_ORDEN`: invocar `rpc_pos_cambiar_canal_o_mesa` (o actualización equivalente de canal/mesa liberando mesa previa y ocupando destino libre) preservando `mesero_nombre` y `creado_por_usuario`.
       - `UNIR_MESA_CONTIGUA` / `SEPARAR_MESA_CONTIGUA`: validar propiedad de la orden activa en `mesa_contigua_numero` (si está ocupada por otra orden) y actualizar `mesas_unidas`/`pos_mesas` igual que en `/api/pos`.
       - `ASIGNAR_CLIENTE_ORDEN`: actualizar `cliente_nombre` y `cliente_telefono` sobre la orden propia.
     - Mantener `ASIGNAR_MESERO_ORDEN` bloqueado con `403 COMANDERO_FORBIDDEN`.
- **Validación de etapa:** `npx tsc --noEmit`
- **Instrucción para Helium Medium:** *Al terminar esta etapa, responde en máximo 5 líneas indicando los 2 archivos modificados y el resultado de `npx tsc --noEmit`.*

---

## Etapa 3 — Alineación `LanStore :4545` (Rust) y Fix `401` Dual-Header en `/api/pos/mis-movimientos`

- **Archivos a modificar (2):**
  1. `src-tauri/src/main.rs`
  2. `app/api/pos/mis-movimientos/route.ts`
- **Cambios quirúrgicos:**
  1. En `src-tauri/src/main.rs`:
     - En `apply_and_queue_action` (L7817–L7821): retirar `"CAMBIAR_CANAL_ORDEN" | "UNIR_MESAS" | "UNIR_MESA_CONTIGUA"` de la lista `COMANDERO_FORBIDDEN`, **manteniendo `"ASIGNAR_MESERO_ORDEN"` bloqueado**.
     - En la guarda `FOREIGN_ORDER_READONLY` de `COMANDERO` (L7893–L7960): agregar `"CAMBIAR_CANAL_ORDEN" | "UNIR_MESAS" | "UNIR_MESA_CONTIGUA" | "SEPARAR_MESA_CONTIGUA" | "ASIGNAR_CLIENTE_ORDEN" | "ACTUALIZAR_DATOS_DOMICILIO"`; resolver `target_ord_id` con fallback a `orden_destino_id`, y para `UNIR_MESAS` (`orden_origen_id`) o `UNIR_MESA_CONTIGUA` (cuando la mesa contigua en `mesas` apunta a otra `orden_activa_id` abierta) verificar también que esa segunda orden pertenezca al mismo mesero (`FOREIGN_ORDER_READONLY` si pertenece a otro).
     - Actualizar el test unitario Rust en L13403–L13422: verificar que `"ASIGNAR_MESERO_ORDEN"` sigue retornando `COMANDERO_FORBIDDEN`, mientras que `"CAMBIAR_CANAL_ORDEN"` y `"UNIR_MESA_CONTIGUA"` tienen éxito para la mesera propietaria (`Maria Perez`) y devuelven `FOREIGN_ORDER_READONLY` para otro mesero (`Carlos Gomez`).
  2. En `app/api/pos/mis-movimientos/route.ts` (L33–L48):
     - Cambiar `if (authCookie || (bearer && !devId))` por `if (authCookie || bearer)` para evaluar siempre `verifyAuthToken(authCookie || bearer)` primero (cuando `posFetch` en Desktop envía `Authorization: Bearer <jwt>` junto con `X-Eliana-Device-Id`, `verifyAuthToken` autoriza limpiamente; si `bearer` es un `eliana_dt_*` de APK móvil, `verifyAuthToken` retorna `null` y cae exactamente igual al bloque `if (!authorized && devToken && devId)`).
- **Validación de etapa:** `npx tsc --noEmit` y `cargo test --manifest-path src-tauri/Cargo.toml lan_store`
- **Instrucción para Helium Medium:** *Al terminar esta etapa, responde en máximo 5 líneas indicando los 2 archivos modificados y el resultado de `tsc` + `cargo test`.*

---

## Etapa 4 — Eliminación del Badge Falso `LAN OFFLINE` en `Mis Ventas y Comandas`

- **Archivos a modificar (2):**
  1. `components/comandero/ComanderoMyMovementsModal.tsx`
  2. `components/comandero/ComanderoMobileApp.tsx`
- **Cambios quirúrgicos:**
  1. En `components/comandero/ComanderoMyMovementsModal.tsx` (0 imports `next/*`):
     - Importar `posFetch` desde `@/lib/posApiClient`.
     - Extender `ComanderoMyMovementsModalProps` con `isOnline?: boolean` y `lanConnected?: boolean`.
     - Reemplazar `usingLocalFallback: boolean` por `dataSource: 'CLOUD' | 'LOCAL_FALLBACK' | null` (inicializado en `null`).
     - En `fetchMovements`:
       - Si `!cloudUrl` (Desktop Tauri `http://tauri.localhost` o Web `/pos` / `/comandero`), ejecutar `posFetch(\`/api/pos/mis-movimientos?fecha=\${encodeURIComponent(fecha)}&usuario=\${encodeURIComponent(waiterName)}\`, { timeoutMs: 6000, headers })` en vez de `fetch` crudo contra `""` (que fallaba contra `tauri.localhost`). Si `cloudUrl` explícito está definido (APK móvil con `deviceToken`), mantener el `fetch` hacia `${base}/api/pos/mis-movimientos?...` con `timeoutMs = 6000`.
       - Al recibir `res.ok && data?.success`, fijar `setDataSource('CLOUD')`.
       - En `applyLocalSnapshot()`, fijar `setDataSource('LOCAL_FALLBACK')`.
     - Calcular el badge de estado de forma veraz (`resolveMovementsConnectionBadge`):
       - Si `dataSource === 'CLOUD'` o `isOnline !== false`: **no mostrar ningún badge `LAN Offline`** (`null`).
       - Si `dataSource === 'LOCAL_FALLBACK'` e `isOnline === false && lanConnected === true`: mostrar badge ámbar `LAN Offline`.
       - Si `dataSource === 'LOCAL_FALLBACK'` e `isOnline === false && !lanConnected`: mostrar badge ámbar `Modo local`.
  2. En `components/comandero/ComanderoMobileApp.tsx` (L2726–L2740):
     - Pasar a `<ComanderoMyMovementsModal />` `isOnline={(typeof navigator === 'undefined' || navigator.onLine !== false) && !lastCloudAttemptFailed}` y `lanConnected={transportMode === 'LAN_CONNECTED'}`.
- **Validación de etapa:** `npx tsc --noEmit`
- **Instrucción para Helium Medium:** *Al terminar esta etapa, responde en máximo 5 líneas indicando los 2 archivos modificados y el resultado de `npx tsc --noEmit`.*

---

## Etapa 5 — Eliminar Redundancia `Mover a otra Mesa` en Modal de Unión y Atajos de Teclado

- **Archivos a modificar (2):**
  1. `components/pos/PosTableTransferModal.tsx`
  2. `hooks/pos/usePosKeyboardNavigation.ts`
- **Cambios quirúrgicos:**
  1. En `components/pos/PosTableTransferModal.tsx` (0 imports `next/*`):
     - Dedicar el modal exclusivamente a **Unir o Separar Mesas Contiguas (`ALT+U`)**:
       - Eliminar la tira superior de 2 pestañas (`transfer-tab-MOVER` / `Mover de Mesa · ALT+V` y `transfer-tab-UNIR`), la alternancia con tecla `Tab` y la grilla duplicada de `mesasLibres` (`mover-mesa-btn-*`).
       - Actualizar el encabezado del modal a `"Unir o Separar Mesas Contiguas (ALT+U)"` y la leyenda inferior de teclado a `"↑↓←→ Navegar · Enter Unir Mesa · Esc Cerrar"`.
       - Cuando `occupiedNums.length === 0` (ticket en Mostrador o Domicilio sin mesa asignada), mostrar: `"Asigna primero una mesa (Alt+S · Asignar Mesa) para poder unirla con su mesa contigua."` (eliminando la mención a la antigua pestaña `Mover de Mesa`).
       - Mantener `initialTab?: 'MOVER' | 'UNIR'` y `onMoverMesa?: (mesaDestino: PosMesa) => Promise<void>` como props opcionales ignoradas para compatibilidad transitoria de compilación hasta la Etapa 10.
  2. En `hooks/pos/usePosKeyboardNavigation.ts`:
     - **Eliminar** el bloque del atajo redundante `Alt+V` (`L652–L658`).
     - En `Alt+M` (`Asignar Personal`, `L615–L621`): exigir `!ctx.isComanderoMode && ctx.perms?.canAssignStaffToOrder !== false && ctx.perms?.canMutateActiveTicket !== false` (deshabilitado por completo en `COMANDERO`).
     - En `Alt+S` (`Asignar/Cambiar Mesa`), `Alt+U` (`Unir Mesa`), `Alt+Q` (`Desasignar Mesa`), `Alt+D` (`Pasar a Domicilio`) y `Alt+C` (`Asignar Cliente`): exigir `ctx.perms?.canMutateActiveTicket !== false` (habilitados en `COMANDERO` sobre tickets propios y bloqueados en preview Solo Lectura).
- **Validación de etapa:** `npx tsc --noEmit`
- **Instrucción para Helium Medium:** *Al terminar esta etapa, responde en máximo 5 líneas indicando los 2 archivos modificados y el resultado de `npx tsc --noEmit`.*

---

## Etapa 6 — Blindaje Hardware Anti-Doble-Pulso y Cobro `F12` en 1 Solo Clic (UI)

- **Archivos a modificar (2):**
  1. `lib/posHardwareBridge.ts`
  2. `components/pos/PosCheckoutModal.tsx`
- **Cambios quirúrgicos:**
  1. En `lib/posHardwareBridge.ts`:
     - En `openCashDrawer(printerIpOverride?: string, modelOverride?: ModeloCajon, options?: { allowDuplicate?: boolean })`:
       - Añadir ventana de deduplicación `DRAWER_DEDUP_WINDOW_MS = 1500` por destino de impresora (`lastDrawerOpenByPrinter: Map<string, number>`): si `!options?.allowDuplicate` y se disparó apertura en los últimos `1500 ms` sobre la misma impresora, retornar `{ ok: true }` sin enviar un segundo pulso RJ11 (las aperturas manuales `F10` pueden pasar `{ allowDuplicate: true }`).
     - En `printSalesReportRawText`: añadir parámetros opcionales `printerIpOverride?: string`, `targetLanHost?: string | null` e `isLocalToCurrentTerminal?: boolean` y propagarlos a `sendRawTicketOutput` (igual que `printCashCloseThermalTicket`).
  2. En `components/pos/PosCheckoutModal.tsx`:
     - Eliminar el estado `drawerStepReady` / `setDrawerStepReady` y todas sus referencias (`L508, L716, L891, L1334–L1337, L2247, L2760, L2782, L2790–L2809`).
     - En `handlePrimaryRightAction`: al confirmar `Cobrar` o `Cobrar Saldo` (clic o `Enter`/`Ctrl+Enter`), ejecutar directamente `handleFinalConfirm()` en **1 solo paso** sin detenerse en `'Confirmar Pago e Imprimir Ticket (Enter)'`.
     - En `handleCobroParcialSeleccion`: cuando existe `onConfirmarCobroSubcuenta`, retirar el `await openCashDrawer()` previo sin destino (`L827–L829`) para que `executeConfirmarCobroSubcuenta` dispare una única apertura sobre el cajón/impresora real de la terminal junto con la impresión automática de la subcuenta (conservar `openCashDrawer` local únicamente en el fallback legado `onRegistrarPagoParcial` sin `onConfirmarCobroSubcuenta` y en `ABONO_CARTERA`).
- **Validación de etapa:** `npx tsc --noEmit`
- **Instrucción para Helium Medium:** *Al terminar esta etapa, responde en máximo 5 líneas indicando los 2 archivos modificados y el resultado de `npx tsc --noEmit`.*

---

## Etapa 7 — Impresión Automática + Apertura de Cajón en 1 Paso y Traslado Unificado en `usePosOrderMutations`

- **Archivo a modificar (1):** `hooks/pos/usePosOrderMutations.ts`
- **Cambios quirúrgicos:**
  1. Añadir prop opcional `openCheckoutCashDrawer?: () => Promise<void>` en los parámetros de `usePosOrderMutations` (con fallback a `openCashDrawer(undefined, 'UNIVERSAL_RJ11')`).
  2. En `executeConfirmarCobro` (`FACTURAR_ORDEN` — Cobro Total o Saldo Restante):
     - Calcular si el pago confirmado incluye efectivo: `const incluyeEfectivo = !isConsumo && Number(payload.pago_efectivo || 0) > 0`.
     - Tras registrar el cobro exitosamente, si `incluyeEfectivo === true`, disparar `void (openCheckoutCashDrawer ? openCheckoutCashDrawer() : openCashDrawer()).catch(() => undefined)` **una sola vez**, manteniendo el único `enqueueThermalPrintJob(\`Factura \${closedConsecutivo}\`, () => safePrintTicket(ticketData))` (protegido contra doble impresión por `PRINT_DEDUP_WINDOW_MS` y contra doble pulso por `DRAWER_DEDUP_WINDOW_MS`).
  3. En `executeConfirmarCobroSubcuenta` (`FACTURAR_SUBCUENTA_ORDEN` — Cobro Parcial independiente):
     - Si `Number(payload.pago_efectivo || 0) > 0` (pago parcial en `EFECTIVO` o `MIXTO` con pata en efectivo `> $0`), disparar `void (openCheckoutCashDrawer ? openCheckoutCashDrawer() : openCashDrawer()).catch(() => undefined)` **una sola vez**, junto con el único `enqueueThermalPrintJob(\`Subcuenta \${finalChild.consecutivo}\`, () => safePrintTicket(ticketData))`.
  4. En `handleAsignarMesaSeleccionada` (`ALT+S` — flujo único para `Asignar Mesa` y `Cambiar Mesa`):
     - Usar `const prevOccupiedNums = getOrdenMesaNumeros(ordenActiva, mesas)` para incluir todas las mesas ocupadas en `tableLocks`, liberar en `intentStoreRef` cada mesa previa distinta de `m.numero`, fijar `mesas_unidas: [m.numero]` y enviar `mesa_id: m.id, mesa_numero: m.numero` en `CAMBIAR_CANAL_ORDEN`.
- **Validación de etapa:** `npx tsc --noEmit`
- **Instrucción para Helium Medium:** *Al terminar esta etapa, responde en máximo 5 líneas indicando el archivo modificado y el resultado de `npx tsc --noEmit`.*

---

## Etapa 8 — Motor Puro y Modal `IMPRIMIR REPORTE DE VENTAS` (Filtro Transversal de Caja + Vista Previa `32ch`/`42ch`)

- **Archivos a modificar (2):**
  1. `lib/posSalesReportEngine.ts`
  2. `components/pos/PosSalesPrintBuilderModal.tsx`
- **Cambios quirúrgicos:**
  1. En `lib/posSalesReportEngine.ts` (0 imports React/`next/*`):
     - Exportar tipos y filtro puro transversal de Caja:
       - `export type SalesReportCajaFilterMode = 'TODAS' | 'SOLO_PRINCIPAL' | 'ESPECIFICA';`
       - `export interface SalesReportCajaFilter { mode: SalesReportCajaFilterMode; cajaNombre?: string | null; principalCajaNombre?: string | null; }`
       - `export function filterSalesReportDataByCaja(params: { filter?: SalesReportCajaFilter; fallbackCajaActual: string; ordenes: SalesReportOrderInput[]; devoluciones?: SalesReportDevolucionInput[]; abonosCredito?: SalesReportAbonoInput[] }): { ordenes: SalesReportOrderInput[]; devoluciones: SalesReportDevolucionInput[]; abonosCredito: SalesReportAbonoInput[]; cajaHeaderLabel: string }`:
         - `mode === 'TODAS'`: conserva todas las cajas y retorna `cajaHeaderLabel = 'TODAS LAS CAJAS'`.
         - `mode === 'SOLO_PRINCIPAL'`: resuelve el nombre objetivo (`principalCajaNombre` o coincidencia `/principal/i` o `fallbackCajaActual`), filtra `ordenes`, `devoluciones` y `abonosCredito` comparando `caja_nombre` normalizado (`trim().toUpperCase()`), y retorna `cajaHeaderLabel = \`CAJA PRINCIPAL (\${target})\`` (o `'CAJA PRINCIPAL'` si ya se llama así).
         - `mode === 'ESPECIFICA'`: filtra `ordenes`, `devoluciones` y `abonosCredito` estrictamente por `cajaNombre` normalizado y retorna `cajaHeaderLabel = target`.
     - Aceptar `cajaFilter?: SalesReportCajaFilter` en `SalesReportInput` y aplicarlo al inicio de `buildSalesReport` antes de `computeSummary`, `consolidateInsumos` y de cualquiera de las 4 ramas (`POR_CAJA`, `POR_INSUMO`, `POR_CANAL`, `POR_METODO_PAGO`), imprimiendo `Caja: ${filtered.cajaHeaderLabel}` en el encabezado.
     - Exponer en `SalesReportResult`:
       - `previewLines: string[]` y `previewText: string` (líneas ajustadas con `Array.from(line).length <= cols` sin los saltos vacíos finales `\n\n\n` de avance físico ESC/POS), conservando `text` (con `\n\n\n`) para la impresora térmica.
  2. En `components/pos/PosSalesPrintBuilderModal.tsx` (0 imports `next/*`):
     - Reducir `SalesPrintScope` a `'DIA_COMPLETO' | 'TURNO_ACTUAL'` y eliminar el botón `'Filtrados'` en `1. Alcance` (`grid-cols-2`: `Día completo` y `Turno actual`).
     - Eliminar por completo la sección `2. Ancho de Papel Térmico` (`58mm` / `80mm`); resolver `anchoMm: SalesReportPaperWidth` automáticamente desde la prop `resolvedPaperWidthMm` (perfil/impresora de recibos de la caja activa, con fallback a `loadElianaPosConfig().anchoTicketMm === 80 ? 80 : 58`).
     - Añadir la sección `2. Caja` (renumerando `3. Modo de Reporte` y `4. Nivel de Detalle / Sub-desglose`) con selector transversal que ofrece:
       - `Todas las cajas`
       - `Solo Caja Principal`
       - Cada caja específica disponible en `cajasDisponibles` (evitando duplicar opción si su nombre ya coincide con `principalCajaNombre`, o mostrándolas explícitamente como cajas individuales).
       - Si el usuario elige `Turno actual`, acotar a `currentSesionId` de `cajaActual` (y si cambia manualmente el selector `2. Caja` a `Todas las cajas` o a otra caja distinta de `cajaActual`, conmutar automáticamente `scope` a `'DIA_COMPLETO'` para evitar combinaciones vacías).
     - Pasar `printerIpOverride`, `targetLanHost` e `isLocalToCurrentTerminal` (desde prop opcional `receiptPrinterRoute`) a `printSalesReportRawText`.
     - **Corregir la vista previa térmica en vivo (`<pre>`):**
       - Renderizar `{report.previewText}` y mostrar `{report.previewLines.length} líneas · {report.cols}ch`.
       - Aplicar estilo monoespaciado fijo explícito **sin CSS `var()` sin definir** (`style={{ fontFamily: "ui-monospace, 'Cascadia Mono', 'Consolas', 'Courier New', 'Liberation Mono', Menlo, Monaco, monospace", width: \`\${report.cols}ch\`, minWidth: \`\${report.cols}ch\`, maxWidth: \`\${report.cols}ch\`, letterSpacing: '0px', fontVariantLigatures: 'none', fontFeatureSettings: '"liga" 0, "calt" 0' }}`, con `overflow-x-hidden` y contenedor `box-content`), garantizando que las líneas `===` y `---` de `32` o `42` caracteres calcen al píxel con el borde derecho del papel.
- **Validación de etapa:** `npx tsc --noEmit`
- **Instrucción para Helium Medium:** *Al terminar esta etapa, responde en máximo 5 líneas indicando los 2 archivos modificados y el resultado de `npx tsc --noEmit`.*

---

## Etapa 9 — Conexión de Perfil de Impresora en `PosSalesHistoryView` y Fallback Monoespaciado Desktop

- **Archivos a modificar (2):**
  1. `components/pos/PosSalesHistoryView.tsx`
  2. `pos-desktop/desktop.css`
- **Cambios quirúrgicos:**
  1. En `components/pos/PosSalesHistoryView.tsx`:
     - Añadir props opcionales `principalCajaNombre?: string | null`, `cajasCatalogoNombres?: string[]`, `resolvedPaperWidthMm?: 58 | 80` y `receiptPrinterRoute?: { direccion?: string; targetLanHost?: string | null; isLocalToCurrentTerminal?: boolean }`.
     - Incluir `cajasCatalogoNombres` en el `useMemo` de `cajasDisponibles` para que el filtro transversal del modal conozca todas las cajas de facturación aunque aún no tengan ventas en el turno.
     - Propagar `cajasDisponibles`, `principalCajaNombre`, `initialCajaFilter={cajaFilter}`, `resolvedPaperWidthMm` y `receiptPrinterRoute` a `<PosSalesPrintBuilderModal />`, eliminando el paso de `ordenesFiltradas`.
  2. En `pos-desktop/desktop.css`:
     - Declarar en `:root` `--font-jetbrains-mono: ui-monospace, "Cascadia Mono", "Consolas", "Courier New", monospace;` para eliminar de raíz la invalidación CSS *IACVT* de `.font-mono` en todas las vistas del ejecutable Tauri WebView2.
- **Validación de etapa:** `npx tsc --noEmit`
- **Instrucción para Helium Medium:** *Al terminar esta etapa, responde en máximo 5 líneas indicando los 2 archivos modificados y el resultado de `npx tsc --noEmit`.*

---

## Etapa 10 — Integración Quirúrgica Aislada en `PosAppShell.tsx` (1 Solo Archivo)

- **Archivo a modificar (1 — AISLADO):** `components/pos/PosAppShell.tsx`
- **Cambios quirúrgicos:**
  1. **Req 1 (Acciones de Mesa en `COMANDERO` + retiro definitivo de `Mover a otra Mesa` + bloqueo de `Asignar Personal`):**
     - En `PosTableActionsDropdown` (`ALT+A`, L6928–L7051):
       - Reemplazar `posConfig.habilitaMesas && !isComanderoMode` por `posConfig.habilitaMesas && perms.canTransferOrMergeTables` para habilitar en `COMANDERO` (sobre tickets propios):
         - `id: 'CAMBIAR_MESA'`, `label: ordenActiva.mesa_numero ? 'Cambiar Mesa' : 'Asignar Mesa'`, `shortcut: 'ALT+S'` → `openAsignarMesaModal()`.
         - `id: 'UNIR_MESA'`, `label: 'Unir Mesa'`, `shortcut: 'ALT+U'` → `setShowTableTransferModal(true)`.
       - **Eliminar** el objeto `id: 'MOVER_MESA'` (`label: 'Mover a otra Mesa'`, `shortcut: 'ALT+V'`).
       - Reemplazar `ordenActiva.canal_venta !== 'MOSTRADOR_LLEVAR' && !isComanderoMode` por `ordenActiva.canal_venta !== 'MOSTRADOR_LLEVAR' && perms.canMutateActiveTicket` en `DESASIGNAR_MESA` (`ALT+Q`).
       - Acotar `PASAR_DOMICILIO` (`ALT+D`) a `perms.canConvertOrderToDelivery && ordenActiva.canal_venta !== 'DOMICILIO'` y `ASIGNAR_CLIENTE` (`ALT+C`) a `perms.canMutateActiveTicket`.
       - Acotar `ASIGNAR_PERSONAL` (`ALT+M`) y el render del modal `{showAsignarMeseroModal && perms.canAssignStaffToOrder && ...}` exclusivamente a `perms.canAssignStaffToOrder` (oculto y bloqueado en `COMANDERO`).
     - En `showMobileTicketActions` (`< lg`, L7079–L7125): ocultar el botón `Mesero` cuando `!perms.canAssignStaffToOrder`, y añadir botones táctiles compactos para `Asignar Mesa`/`Cambiar Mesa`, `Unir Mesa`, `Desasignar Mesa` y `Pasar a Domicilio` gobernados por `perms`.
     - En el modal `showAsignarMesaModal` (`Alt+S`, L9953–L9960): actualizar título dinámico a `{ordenActiva.mesa_numero ? 'Cambiar Mesa de' : 'Asignar Mesa a'} {getOrdenTabLabel(ordenActiva)}`.
  2. **Req 2 (`Mis Ventas y Comandas`):**
     - En `<ComanderoMyMovementsModal />` (L9139–L9146): pasar `isOnline={isOnline}` y `lanConnected={lanConnected}`.
  3. **Req 3 (Apertura de cajón de la terminal en Cobro 1-Paso):**
     - Definir callback `openCheckoutCashDrawer` (reutilizando `getAccessibleDrawersForTerminal(boundCaja, dispositivos)[0]` → `executeOpenTargetDrawer`, o fallback `openCashDrawer(resolvePrinterTarget('CAJA'), 'UNIVERSAL_RJ11')`) y pasarlo a `usePosOrderMutations`.
  4. **Req 4 (`PosSalesHistoryView` → `PosSalesPrintBuilderModal`):**
     - Resolver ruta de impresora de recibos de la caja (`resolvePrinterForAction({ purpose: 'CAJA_RECIBO', currentCaja: boundCaja, cajasCatalogo, dispositivos, fallbackConfig: posConfig })`) y pasar `resolvedPaperWidthMm={receiptRoute.anchoPapel}`, `receiptPrinterRoute={{ direccion: receiptRoute.direccion, targetLanHost: receiptRoute.targetLanHost, isLocalToCurrentTerminal: receiptRoute.isLocalToCurrentTerminal }}`, `principalCajaNombre={cajasCatalogo.find((c) => c.es_principal)?.nombre || null}` y `cajasCatalogoNombres={cajasCatalogo.filter((c) => c.tipo_terminal !== 'COMANDERO_SALON').map((c) => c.nombre)}` a `<PosSalesHistoryView />`.
- **Validación de etapa:** `npx tsc --noEmit`
- **Instrucción para Helium Medium:** *Al terminar esta etapa, responde en máximo 5 líneas indicando las 4 conexiones integradas en `PosAppShell.tsx` y el resultado de `npx tsc --noEmit`.*

---

## Etapa 11 — Alineación de Contratos Unitarios Existentes de RBAC y Propiedad en Comandero

- **Archivos a modificar (2):**
  1. `tests/comanderoOwnershipAndFilters.test.ts`
  2. `tests/posTerminalCapabilitiesRbac.test.ts`
- **Cambios quirúrgicos:**
  1. En `tests/comanderoOwnershipAndFilters.test.ts` (L33–L60):
     - Verificar que `ASIGNAR_MESERO_ORDEN` permanece en `COMANDERO_FORBIDDEN_ACTIONS` (`isComanderoActionAllowed('ASIGNAR_MESERO_ORDEN', true).allowed === false`).
     - Verificar que `CAMBIAR_CANAL_ORDEN`, `UNIR_MESAS`, `UNIR_MESA_CONTIGUA`, `SEPARAR_MESA_CONTIGUA`, `ASIGNAR_CLIENTE_ORDEN` y `ACTUALIZAR_DATOS_DOMICILIO` están permitidos por `isComanderoActionAllowed(..., true)` pero incluidos obligatoriamente en `COMANDERO_OWNED_MUTATION_ACTIONS`.
  2. En `tests/posTerminalCapabilitiesRbac.test.ts` (L249–L285):
     - Verificar que en `COMANDERO_PC` y `COMANDERO_ANDROID`: `canAssignStaffToOrder === false`, `canManageCounterAndDelivery === false`, `canChargeAndInvoiceF12 === false`, `canTransferOrMergeTables === true` (en ticket propio) y `canConvertOrderToDelivery === true` (en ticket propio), pasando ambos a `false` cuando `isForeignReadOnlyTicket === true`.
- **Validación de etapa:** `npx vitest run tests/comanderoOwnershipAndFilters.test.ts tests/posTerminalCapabilitiesRbac.test.ts`
- **Instrucción para Helium Medium:** *Al terminar esta etapa, responde en máximo 5 líneas indicando los 2 tests actualizados y el resultado de Vitest.*

---

## Etapa 12 — Suite Vitest Integral `WP-UX-OPS-FLOW-01`, Compuertas Finales y Build Desktop Único

- **Archivos a tocar (2):**
  1. `[MODIFICAR]` `tests/posEndToEndEcosystemParity.test.ts`
  2. `[NUEVO]` `tests/posUxOpsFlow01.test.ts`
- **Especificación de pruebas:**
  1. En `tests/posEndToEndEcosystemParity.test.ts` (L872–L892): actualizar la aserción de `COMANDERO_PC`/`COMANDERO_ANDROID` validando `canAssignStaffToOrder === false` y `canTransferOrMergeTables === true` en ticket propio (`false` en ticket ajeno Solo Lectura), conservando el invariante `CAJA_PRINCIPAL === CAJA_AUXILIAR`.
  2. En `tests/posUxOpsFlow01.test.ts` `[NUEVO]`:
     - **Req 1:** Ausencia total de `'Mover a otra Mesa'`, `'MOVER_MESA'` y atajo `'v'` (`Alt+V`) en `PosAppShell.tsx`, `PosTableTransferModal.tsx` y `usePosKeyboardNavigation.ts`; visibilidad de `Asignar Mesa`/`Cambiar Mesa`, `Unir Mesa`, `Desasignar Mesa`, `Asignar Cliente` y `Pasar a Domicilio` en `COMANDERO` sobre ticket propio y ocultamiento estricto de `Asignar Personal` (`Alt+M`).
     - **Req 2:** Contrato de `ComanderoMyMovementsModal.tsx` + `/api/pos/mis-movimientos/route.ts`: uso de `posFetch` cuando `!cloudUrl`, validación JWT sin cortocircuito por `devId`, y garantía de que `LAN Offline` jamás se renderiza cuando `dataSource === 'CLOUD'` o `isOnline === true` (`effectiveLanHost: ""`).
     - **Req 3:** Ausencia de `drawerStepReady` y de `'Confirmar Pago e Imprimir Ticket'` en `PosCheckoutModal.tsx`; deduplicación `DRAWER_DEDUP_WINDOW_MS` en `openCashDrawer`; disparo en 1 solo paso de impresión + apertura de cajón cuando `pago_efectivo > 0` tanto en cobro total (`EFECTIVO` y `MIXTO` con efectivo) como en cobro parcial (`EFECTIVO` y `MIXTO` con efectivo), y cero apertura cuando `pago_efectivo === 0` (`DATAFONO`/`TRANSFERENCIA`/`CREDITO`/`CONSUMO_INTERNO`).
     - **Req 4:** `filterSalesReportDataByCaja` y `buildSalesReport` aplican transversalmente `TODAS`, `SOLO_PRINCIPAL` y `ESPECIFICA` sobre los 4 modos (`POR_CAJA`, `POR_INSUMO`, `POR_CANAL`, `POR_METODO_PAGO`), filtrando `ordenes`, `devoluciones` y `abonosCredito`; ausencia de `'FILTRADOS'` y de `'Ancho de Papel Térmico'` en `PosSalesPrintBuilderModal.tsx`; toda línea de `previewLines` cumple `Array.from(line).length <= report.cols` (`32` y `42`, incluidas `===`) y el `<pre>` define `fontFamily` monoespaciada explícita sin `var(--font-jetbrains-mono)`.

### Compuertas Obligatorias de Cierre (ejecutar en este orden exacto)

```powershell
npx tsc --noEmit
npx vitest run tests/posUxOpsFlow01.test.ts tests/posSalesReportEngine.test.ts tests/comanderoOwnershipAndFilters.test.ts tests/comanderoMovementsAndWaiterSwitch.test.ts tests/posTerminalCapabilitiesRbac.test.ts tests/posEndToEndEcosystemParity.test.ts tests/posCloudPollingPolicy.test.ts
cargo test --manifest-path src-tauri/Cargo.toml lan_store
git diff --check
npm run pos:build
```

> **Recordatorio estricto post-build:** **NO** ejecutar `npm run comandero:build:apk` ni `git push` al cerrar la Etapa 12.
> **Instrucción para Helium Medium:** *Al terminar esta etapa final, responde en máximo 5 líneas con el resultado de `tsc`, `vitest`, `cargo test`, `git diff --check`, `npm run pos:build` y la línea obligatoria de impacto de build.*

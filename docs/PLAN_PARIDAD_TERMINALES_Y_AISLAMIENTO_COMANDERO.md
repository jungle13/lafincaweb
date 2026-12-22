# AUDITORÍA ARQUITECTÓNICA INTEGRAL Y PLAN MAESTRO — NÚCLEO ÚNICO REAL, PARIDAD TOTAL MÓDULO POR MÓDULO (`PRINCIPAL` = `AUXILIAR`), MATRIZ (`TERMINAL × RBAC`) Y AISLAMIENTO ESTRICTO EN COMANDERAS (PC + ANDROID APK)

**Proyecto:** ELIANA POS / La Finca  
**Arquitecto Autor:** Antigravity Carbon  
**Ejecutor Objetivo:** Helium Medium (`WP-PAR-01` .. `WP-PAR-05`)  
**Referencia Viva:** `docs/PROJECT_CONTEXT.md`  
**Invariantes Duros Innegociables:**
- **Cero migraciones SQL nuevas.**
- **Cero imports `next/*`** en `lib/*`, `hooks/pos/*`, `components/pos/*`, `components/comandero/*` y `components/admin-pos/*` (compatibilidad estricta con Vite Desktop `pos-desktop/` y Capacitor Android `comandero-apk/`).
- **Cero exports no-HTTP** en `app/api/**/route.ts`.
- **Tests exclusivamente en `tests/`** (prohibido `__tests__/`).
- Preservación intacta de `WP-RES-01..04`, `WP-AUTO-01..04`, `WP-PRT-01..03`, `WP-CAT-01..04` y `WP-BUG-01..02`.

---

## 1. DIAGNÓSTICO FORENSE INTEGRAL (`archivo:línea`)

> **Nota sobre estructura real del repositorio:** `hooks/pos/usePosSyncAndOutbox.ts` no existe como módulo independiente; la sincronización y drenaje del outbox viven en `components/pos/PosAppShell.tsx:582-1540` apoyados en `lib/posOutboxSyncEngine.ts:1-630`. Asimismo, los permisos RBAC de `pos_cargos` y `permisos_override` residen en `lib/rbacPermissions.ts:1-228` y `lib/authServer.ts:1-427` (no existe `lib/posRoles.ts`).

---

### 1.1 Hallazgos Forenses Base Conservados (Errores `"Acción POS no reconocida"`, Split-Brain `:4545`, Fuga `LUCERO`/`MARIA` y Duplicados UI)

#### A. Emisor único de `"Acción POS no reconocida"` y vectores de disparo
1. **Emisor único en todo el codebase:** `app/api/pos/route.ts:6392` (`return NextResponse.json({ success: false, error: 'Acción POS no reconocida' }, { status: 400 });`).  
   *(Otros endpoints emiten textos distintos: `app/api/pos/comandero-bridge/route.ts:1220` devuelve `'Acción no soportada en puente'` y `app/api/pos/cajas/route.ts:180` devuelve `'Acción no soportada'`).*
2. **Vector Crítico 1 — Desalineación de nombres de acciones entre UI, `:4545`, `/api/pos` y `comandero-bridge`:**
   - `ELIMINAR_ITEM_PENDIENTE`: aceptada en `src-tauri/src/main.rs:2544,7712`, `app/api/pos/comandero-bridge/route.ts:837` y `lib/posMultiTerminal.ts:49`, pero **inexistente en `app/api/pos/route.ts`** (solo existe `ANULAR_ITEM_ORDEN` en `route.ts:2444`). Al drenar `SYNC_OUTBOX_BATCH` (`route.ts:5861`), cae en `route.ts:6392` (`400`).
   - `ACTUALIZAR_CANTIDAD`: aceptada en `src-tauri/src/main.rs:2540,7714`, `app/api/pos/comandero-bridge/route.ts:553` y `lib/posMultiTerminal.ts:50`, pero **inexistente en `app/api/pos/route.ts`** (`ACTUALIZAR_ITEM_PRECIO_CANTIDAD` en `route.ts:4208`).
   - `AVANZAR_KDS_COCINA`: emitida por `components/comandero/ComanderoMobileApp.tsx:1782` hacia `POST /lan/action` (`:4545`). Como `apply_and_queue_action` (`src-tauri/src/main.rs:7146-8798`) **carece de whitelist y encola ciegamente toda acción desconocida** en `sync_outbox` (`main.rs:8767,8778`), `CAJA_PRINCIPAL` la reenvía en `SYNC_OUTBOX_BATCH` a `app/api/pos/route.ts:5861` (que solo acepta `ACTUALIZAR_ESTADO_COCINA` en `route.ts:4451`), recibiendo `400 Acción POS no reconocida` y enviándola a cuarentena.
   - `MARCAR_IMPRESION_REMOTA`: emitida por el worker keepalive de `pos-desktop/main.tsx:363` cada 15s al imprimir trabajos remotos, pero **inexistente en `app/api/pos/route.ts`** (que solo implementa `CONFIRMAR_IMPRESION_REMOTA` en `route.ts:5849`).
   - `ANULAR_ORDEN`: aceptada en `src-tauri/src/main.rs:2173,8126`, pero **inexistente en `app/api/pos/route.ts`** (`ANULAR_ORDEN_COMPLETA` en `3866`).
   - `PROBAR_IMPRESION_TERMINAL`: implementada en `app/api/pos/comandero-bridge/route.ts:1049`, pero **ausente en `app/api/pos/route.ts` y `src-tauri/src/main.rs`** (si entra por `:4545`, se encola en `sync_outbox` y falla en `route.ts:6392`).
   - `APLICAR_RECARGO_MENU_DIA`: enviada por `ComanderoMobileApp.tsx:804` y `useMenuDelDiaFlow.ts:350`, implementada en `app/api/pos/route.ts:4508` y `src-tauri/src/main.rs:7819`, pero **ausente en `app/api/pos/comandero-bridge/route.ts`** (falla con `400 Acción no soportada en puente` cuando Android opera por `CLOUD_CONNECTED`).
   - `ENVIAR_COMANDA` en `comandero-bridge`: `app/api/pos/comandero-bridge/route.ts:1130-1133` invoca `rpc_pos_enviar_comanda` con `p_nota_general: ''` quemado, **descartando silenciosamente `body.nota_general`** enviada por Android (`ComanderoMobileApp.tsx:1494`).
3. **Vector Crítico 2 — Split-Brain Cloud vs `LanStore :4545` en `CAJA_AUXILIAR` (`SECUNDARIA`):**
   - `PosAppShell.tsx:1005-1007`: `shouldReadLocalLan` vale `false` en `CAJA_SECUNDARIA` cuando `isOnline === true`, por lo que `AUXILIAR` lee Cloud directo mientras `PRINCIPAL` opera o retiene outbox en `:4545`.
   - `PosAppShell.tsx:1237`: `if (!lanConnected && !isLanHostedWeb && isOnline) return;` **apaga el long-polling `lanWaitChange` (<25ms) en `AUXILIAR` y `COMANDERO_PC`** mientras haya internet, causando desincronización de totales (`Mesa 10` en `$20.000` vs `$60.000`/`$40.000`).
   - `PosAppShell.tsx:1466-1534`: `executePosAction` en `AUXILIAR` golpea `posFetch('/api/pos')` usando `eliana_pos_server_url`; si ese despliegue Cloud está desfasado y devuelve `HTTP 400`, `isRetriableCloudOutageError` (`lib/posApiClient.ts:862-885`) no conmuta a `:4545`.
4. **Cuatro bugs internos en `LanStore :4545` (`src-tauri/src/main.rs`):**
   - `ABRIR_O_AGREGAR_ORDEN` (`main.rs:7501`) devuelve `orden` pero **no retorna `items`**, impidiendo que `usePosOrderMutations.ts:820-833` y `ComanderoMobileApp.tsx:729-737` registren `tempItemId -> realItemId` en modo LAN.
   - `ACTUALIZAR_ITEM_GRUPO_ORDEN` (`main.rs:7825`) llama `apply_update_group_item_on_root(&mut root, &op_json, None)` con `id_map = None` en vez de `Some(&persisted_id_map)`, y en `main.rs:6226-6239` no reutiliza `item_group_instance_id` (`main.rs:1294-1325`).
   - **Consolidación de grupos en 2 requests no atómicos** (`usePosOrderMutations.ts:966-977` y `ComanderoMobileApp.tsx:1027-1037`: `ACTUALIZAR_ITEM_PRECIO_CANTIDAD` + `ANULAR_ITEM_ORDEN`), dejando ítems duplicados si el segundo falla o compite con un polling.
   - **Rama duplicada y código muerto en `CAMBIAR_ESTADO_MANUAL_MESA`:** `main.rs:7879` captura primero `action == "CAMBIAR_ESTADO_MANUAL_MESA"` con una implementación incompleta (lee `motivo_estado` en vez de `motivo`, no limpia `estado`/`mesero_actual` al liberar ni retorna `mesa`), dejando **100% inalcanzable** la implementación completa ubicada más abajo en `main.rs:8556-8619`.

#### B. Fuga de Tickets Ajenos en Comanderas (`LUCERO` viendo `Mesa 10` de `MARIA`) y Controles Abiertos en Solo Lectura
1. `PosAppShell.tsx:2122-2146`: `ordenesAbiertas` incluye todos los meseros y `ordenActiva` / `useEffect` auto-seleccionan ciegamente `ordenesAbiertas[0]`; luego `ordenesAbiertasStrip` (`2228-2230`) inyecta `ordenActiva` en la tira superior aunque no sea del mesero.
2. `lib/posMultiTerminal.ts:60-76` (`isOrderOwnedByWaiter`): retorna `true` si `isAdmin === true` (`69`) o si `!owner` (`73`, ej. tickets de `Mostrador` creados en Caja sin `mesero_nombre`), filtrando órdenes ajenas/de mostrador dentro de Comanderas PC y Android (`ComanderoTablesScreen.tsx:108-116`, `ComanderoMobileApp.tsx:1840-1844`).
3. `PosAppShell.tsx:2775-2792` (`handleCambiarTicketDireccion`) cicla sobre `ordenesAbiertas` global y `handleCloseUserSessionOnly` (`3949-3956`) no limpia `ordenActivaId` ni preview ajeno al cerrar sesión de mesero.
4. En vista de mesa ajena (`isForeignComanderoOrder === true`), `PosAppShell.tsx` deja activos `Borrar Art. (DEL)` (`5138`), `Eliminar (SHIFT+DEL)` (`5450, 6133`), botones `-`/`+`/`Nota`/`Trash2` por fila (`5604-5648, 5804-5848`), buscador `Agregar` (`5006`), panel catálogo/grupos (`5868`), un segundo botón `[F6 Comandar]` activo en footer (`6113-6119` frente a `6150-6158`) y el atajo físico `F6` (`usePosKeyboardNavigation.ts:479`). En Android (`ComanderoOrderScreen.tsx:801-817, 890-959`), falta botón `"Cerrar vista"` y siguen visibles buscador, multiplicadores `x1..x5` y pestañas de catálogo.
5. En Header de `COMANDERO_PC` (`PosAppShell.tsx`), aparecen duplicados dos botones `Cerrar Sesión` (`F4` en `4701-4714` y `ALT+L` en `4807-4818`), dos botones OTA `Actualizar` (`4729-4752` y `4791-4805`) y el botón `Salir` (`4820`) que en `pos-desktop/main.tsx:552-556` ejecuta `clearTerminalBinding()`, desvinculando accidentalmente la Comandera.

---

### 1.2 Frente A — Auditoría Exhaustiva Módulo por Módulo (11 Módulos / Flujos)

| # | Módulo / Flujo | `CAJA_PRINCIPAL` | `CAJA_AUXILIAR` (`SECUNDARIA`) | `COMANDERO_PC` | `COMANDERO_ANDROID` (APK) | Brechas Forenses Exactas (`archivo:línea`) |
| :-: | :--- | :---: | :---: | :---: | :---: | :--- |
| **1** | **Tickets (`F1`) + Menú del Día (4 pasos) + Grupos (3 niveles)** | ⚠️ | ❌ Split-brain + 400 | ❌ Fuga tickets + reset | ⚠️ Divergente | • `AUXILIAR` sufre split-brain Cloud vs `:4545` (`PosAppShell.tsx:1006,1237,1466`).<br>• `:4545` no devuelve `items` en `ABRIR_O_AGREGAR_ORDEN` (`main.rs:7501`) y pasa `id_map = None` en `ACTUALIZAR_ITEM_GRUPO_ORDEN` (`main.rs:7825`).<br>• Consolidación no atómica en 2 requests (`usePosOrderMutations.ts:966-977`, `ComanderoMobileApp.tsx:1027-1037`).<br>• `APLICAR_RECARGO_MENU_DIA` falta en `comandero-bridge/route.ts` (falla `400` en Android Cloud).<br>• Pasos fantasma: `useMenuDelDiaFlow.ts:193-206` y `PosAppShell.tsx:2639-2645` no limpian `activeGroupProductId`/`catFiltro`/paso cuando los pendientes quedan en `0` o cambia el mesero. |
| **2** | **Mapa de Mesas (`F2`)** | ✅ | ⚠️ Sin live `:4545` | ❌ Acciones Caja expuestas | ⚠️ Dead code + Estado | • `COMANDERO_PC` expone botón `Venta Mostrador / Para Llevar` (`PosAppShell.tsx:6240-6246`) y botón `Estado` manual (`6415-6425`).<br>• `ComanderoOrderScreen.tsx:177,1813-1856` y `ComanderoMobileApp.tsx:1662-1714` conservan código muerto de `Mover/Unir Mesa` prohibido con `403` en `comandero-bridge:1095-1115`.<br>• `main.rs:7879` sombrea el handler real de `CAMBIAR_ESTADO_MANUAL_MESA` (`main.rs:8556`).<br>• Falta banner/botón unificado `"Cerrar vista"` al consultar mesa ajena en PC y Android. |
| **3** | **Domicilios (`Shift+F2`)** | ✅ | ⚠️ Sin live `:4545` | ❌ **FUGA CRÍTICA DE COBRO** | ➖ Oculto (Solo Salón) | • **Hallazgo grave en `COMANDERO_PC`:** `navModules` (`PosAppShell.tsx:3895-3902`) **NO oculta `DOMICILIOS (Shift+F2)`** en modo Comandero. Dentro de `DOMICILIOS` (`6462-6592`), un mesero en Comandera ve todos los domicilios, puede crear/asignar domiciliario y **ve el botón `Liquidar Pago (F12)` (`6555-6566`)**, el cual abre `PosCheckoutModal` (`6833` tampoco valida `!isComanderoMode`)! En Comanderas (PC y Android), Domicilios debe estar deshabilitado por capacidad de terminal (`canManageCounterAndDelivery = false`).<br>• **Acción rota en botón `En Ruta` / `Entregado`:** `PosAppShell.tsx:6580,6583` dispara `ACTUALIZAR_ESTADO_DOMICILIO`, acción que existe en `:4545` (`main.rs:7853`) pero **NO existe en `app/api/pos/route.ts`** (cae en `route.ts:6392` `400 Acción POS no reconocida` tanto Online en `PRINCIPAL`/`AUXILIAR` como al drenar `SYNC_OUTBOX_BATCH`!). |
| **4** | **Impresión Comandas (`F6`), Precuentas (`ALT+P`) e Impresoras (`WP-PRT-01..03`)** | ✅ | ⚠️ Escaneo `:9100` bloqueado | ⚠️ Doble `F6` + `MARCAR_...` | ❌ Sin acceso UI a Ajustes Admin | • `lib/posPeripheralManager.ts:644` bloquea `scanLanPrinters()` si `rolTerminal !== 'PRINCIPAL'`, impidiendo detectar impresoras `:9100` desde `CAJA_AUXILIAR`.<br>• `pos-desktop/main.tsx:363` envía `MARCAR_IMPRESION_REMOTA` -> `400` en `route.ts:6392`.<br>• `comandero-bridge/route.ts:1132` ignora `nota_general` al enviar comanda en Android Cloud.<br>• **Brecha en Android APK:** `ComanderoPinScreen.tsx:35` recibe `onOpenLanSetup` pero **no renderiza ningún botón de Ajustes/Impresoras**, `ComanderoTablesScreen.tsx:39` ni siquiera lo desestructura, y `showWifiLockOverlay` (`ComanderoMobileApp.tsx:1949`) abre `ComanderoLanSetupScreen` **sin exigir `verifyAdminSettingsAccess` (`WP-PRT-01`)** ni exponer selector/prueba de impresoras sincronizado. |
| **5** | **Cobro y Facturación (`F12`) + Cajón (`F10`)** | ✅ | ⚠️ Sin bus `:4545` online | ❌ Modal accesible vía Domicilios | ✅ Bloqueado | • `FACTURAR_ORDEN`, `REGISTRAR_PAGO_PARCIAL`, `ELIMINAR_PAGO_PARCIAL`, `CREDITO` estricto y `REGISTRAR_APERTURA_CAJON_SIN_VENTA` funcionan en `/api/pos` y `:4545`, pero en `CAJA_AUXILIAR` online no notifican a `:4545` al instante por tener apagado el bus LAN-First, retrasando la liberación de mesa en `PRINCIPAL`/Comanderas hasta el siguiente polling Cloud.<br>• `PosAppShell.tsx:6833` y `7013` deben blindarse con `capabilities.canChargeAndInvoiceF12` y `capabilities.canOpenCashDrawerF10`. |
| **6** | **Ventas / Devoluciones (`F5`)** | ✅ | ⚠️ Sin RBAC granular | ✅ Oculto | ✅ Oculto | • `ANULAR_TICKET_FACTURADO`, `DEVOLVER_ITEM_FACTURADO` y `DEVOLVER_TICKET_COMPLETO` están soportados en `route.ts` y `:4545` (`main.rs:8127,8726`).<br>• Sin embargo, `PosCancelCommandedItemModal` / anulación pre-pago con política `CAJA_CON_AUDITORIA` (`lib/posConfig.ts:72-84`, `lib/posApiClient.ts:608-613`) discrimina `SECUNDARIA` exigiendo flag extra `permitirAnulacionAuditoriaEnSecundaria`, rompiendo `PRINCIPAL === AUXILIAR`.<br>• En `F5`, un usuario `BODEGA` logueado en Caja ve `Ventas / Dev.` sin tener `acceso_libro_caja` ni rol de cajero/admin. |
| **7** | **Cartera (`Shift+F5`) y Clientes (`Shift+F9`)** | ✅ | ✅ (salvo bus `:4545`) | ✅ Oculto | ✅ Oculto | • `CREAR/ACTUALIZAR/ELIMINAR_CLIENTE_POS` y `REGISTRAR_ABONO_CREDITO` están en `route.ts` y `:4545` (`main.rs:7148,8717`), pero cuando `CAJA_AUXILIAR` crea un cliente online (`PosAppShell.tsx:3810-3878`), `pushHotCatalogMirrorToLan` (`1312-1321`) hace `return` si `rolTerminal !== 'PRINCIPAL'`, dejando a `:4545` sin el cliente recién creado hasta un `scope=full` posterior.<br>• Sin filtro RBAC: `BODEGA` sin `acceso_libro_caja` puede abrir `CARTERA` y `F7/F8` si entra a `/pos`. |
| **8** | **Pedidos CRM (`F9`), Entradas/Salidas (`F7/F8`) y Productos/Stock (`F3/F4`)** | ⚠️ `:4545` sin mutación local | ⚠️ `pushHotCatalogMirrorToLan` apagado | ✅ Oculto | ✅ Oculto | • `PosAppShell.tsx:358`: `const canEditProducts = user?.role !== 'OPERATIVO_POS'` — **bug RBAC**: si `user` es `null` o `BODEGA`, evalúa `true` permitiendo editar precios/productos sin `acceso_admin_total`, y si un `OPERATIVO_POS` tiene `permisos_override.acceso_admin_total = true`, le bloquea edición.<br>• `PosInventoryModule` (`F4`, `PosAppShell.tsx:6705-6722`) **no recibe `canAdjustInventory`**, exponiendo ajustes manuales a `CAJERO`/`MESERO` sin `acceso_admin_total` ni `acceso_costeo`/`acceso_ingreso_rapido`.<br>• `GUARDAR_PRODUCTO_POS`, `ELIMINAR_PRODUCTO_POS`, `AJUSTAR_INVENTARIO_POS` y `TOMAR_PEDIDO_CRM_EN_CAJA` requieren conexión Cloud (si caen en `:4545` offline, `main.rs:8767` los encolaría sin mutar catálogo ni validar permisos; deben marcarse online-only con mensaje claro si no hay nube). |
| **9** | **Turnos, Corte de Caja (`Shift+F4`) y Turno Previo (`WP-BUG-02`)** | ⚠️ Fuga RBAC multicaja | ❌ Asimetría en consolidado | ✅ Sin turno | ✅ Sin turno | • **Bug crítico Eje 1 vs Eje 2 en `PosAppShell.tsx:6745-6749`:** `canViewAllCajas={posConfig.rolTerminal === 'PRINCIPAL' || user?.role === 'ADMIN' || user?.role === 'GESTOR'}`. Consecuencias: (1) En `CAJA_PRINCIPAL`, un `CAJERO` raso ve las ventas consolidadas de todas las cajas; (2) En `CAJA_AUXILIAR`, un usuario con `acceso_admin_total` por `pos_cargos`/`permisos_override` o `SUPER_ADMIN_USERNAMES` cuyo `role` no sea literal `'ADMIN'`/`'GESTOR'` pierde el consolidado. Debe depender **únicamente** del permiso RBAC (`acceso_admin_total`), idéntico en `PRINCIPAL` y `AUXILIAR`.<br>• Resolución de turno previo (`orphanSesionActiva` / `WP-BUG-02`) ya opera bien en `route.ts` y `:4545`, pero en `AUXILIAR` requiere el bus LAN-First coherente para ver sesiones locales de `:4545` sin desfase. |
| **10** | **Catálogo Dinámico y Sync en Vivo (`WP-CAT-01..04`)** | ✅ | ⚠️ No espeja a `:4545` | ⚠️ Categorías fijas en tabs | ❌ Ignora `pos_categorias` | • En `PosAppShell.tsx:2169`, `categoriasProductos` tiene solo `['TODAS', 'MENÚ DEL DÍA', 'GRUPOS']` sin chips de `pos_categorias` dinámicas para filtrado rápido en `TODAS`, y en `ComanderoLanState` (`lib/comanderoLanClient.ts:50-62`) + `ComanderoMobileApp.tsx:98-103,239-258` **se descarta el campo `categorias` (`pos_categorias`)** que `GET /api/pos/comandero-bridge:218,324` y `:4545` ya envían, además de no usar `categorias` en `doesItemRequireKitchenComanda` (`ComanderoMobileApp.tsx:1372`, `ComanderoOrderScreen.tsx:677`)! **Bug real:** en Android, si el admin activa `requiere_comanda = true` en una categoría dinámica `pos_categorias` (ej. *Jugos en Jarra*), Android no pasa `state.categorias` a `doesItemRequireKitchenComanda(it, state.productos, state.categorias)` y **omite comandar esos productos**! |
| **11** | **Resiliencia Offline y UI Silenciosa (`WP-RES` + `WP-AUTO`)** | ✅ | ⚠️ Tooltip fijo + Diagnóstico abierto | ⚠️ Tooltip fijo + Diagnóstico abierto | ❌ Muestra IP/Nube técnica | • `lib/posSyncDiagnostics.ts:60-66` tiene quemado `"Trabajando en Caja Principal..."` incluso en `CAJA_AUXILIAR` y `COMANDERO`.<br>• **Brecha de seguridad RBAC (`PosAppShell.tsx:3984-3995`):** el atajo `Ctrl+Shift+Alt+D` abre `PosSyncInspectorDrawer` (que permite descartar operaciones en cuarentena) **sin verificar `canAccessSupportDiagnostics`**.<br>• **Brecha RBAC en Ajustes de Caja (`PosAppShell.tsx:4972`):** `Configuración Terminal` solo pide PIN Admin cuando `isComanderoMode === true`; en `CAJA_PRINCIPAL` o `CAJA_AUXILIAR`, cualquier `CAJERO` sin permisos admin abre `PosTerminalSettingsModal` y puede alterar `rolTerminal`, `ipCajaPrincipal` o políticas antifraude.<br>• Android (`comanderoTheme.ts:55-69`) muestra jerga técnica (`Wi-Fi Local · 192.168.x.x:4545`, `Conectado · Nube ELIANA`) en vez del indicador silencioso unificado de 3 estados (`En línea` / `Sincronizando` / `Modo local`). |

---

### 1.3 Frente B — Auditoría y Matriz Completa `(Tipo de Terminal × Rol / Permisos RBAC del Usuario)`

#### A. Incoherencias Eje 1 (Terminal) vs Eje 2 (Usuario RBAC) detectadas en código
1. **`PosAppShell.tsx:6745-6749` (`canViewAllCajas`):** Chequea `posConfig.rolTerminal === 'PRINCIPAL'` cuando debía chequear permiso RBAC (`effectivePerms.acceso_admin_total`), filtrando totales globales multicaja a cajeros no autorizados en Caja Principal y rompiendo paridad con Caja Auxiliar.
2. **`lib/posConfig.ts:72-84` y `lib/posApiClient.ts:608-613` (`canCancelCommandedWithAudit`):** Chequea `rol === 'PRINCIPAL'` vs `SECUNDARIA` (`permitirAnulacionAuditoriaEnSecundaria`), haciendo que el mismo cajero/admin tenga flujos distintos de anulación en Caja Principal vs Caja Auxiliar.
3. **`lib/posPeripheralManager.ts:644` (`autoDiscoverAndRegisterPeripherals`):** Chequea `params.rolTerminal === 'PRINCIPAL'` para `scanLanPrinters()`, impidiendo que un Admin configure impresoras `:9100` desde Caja Auxiliar.
4. **`PosAppShell.tsx:1314-1317` (`pushHotCatalogMirrorToLan`):** Solo espeja cambios calientes de catálogo/clientes/insumos a `:4545` si `rolTerminal === 'PRINCIPAL'`, dejando `:4545` desactualizado cuando un Admin edita desde `CAJA_AUXILIAR`.
5. **`lib/posMultiTerminal.ts:62,69` (`isOrderOwnedByWaiter`):** Chequea `if (isAdmin) return true;`, provocando que cuando un usuario `ADMIN` o `GESTOR` abre una Comandera (`COMANDERO_PC` o `COMANDERO_ANDROID`), **se rompa el aislamiento de tickets** y su tira se llene con todas las mesas de todos los meseros por defecto.
6. **`PosAppShell.tsx:358` (`canEditProducts`):** Usa `user?.role !== 'OPERATIVO_POS'` en lugar de `resolveEffectivePermissions(...)`, ignorando `pos_cargos` y `permisos_override`, habilitando edición cuando `user === null` o `role === 'BODEGA'`.
7. **`PosAppShell.tsx:3903-3935, 4970-4995, 3984-3995`:** En `CAJA_PRINCIPAL` / `CAJA_AUXILIAR` no filtra módulos ni acciones por `CargoPermissions` (`F3 Productos`, `F4 Inventario`, `F5 Ventas/Dev`, `F7/F8 Flujo Caja`, `Shift+F5 Cartera`, `Configuración Terminal`, `Ctrl+Shift+Alt+D` Inspector Sync).
8. **`ComanderoPinScreen.tsx:43-57`:** Permite que perfiles sin `acceso_comandas` entren como meseros si `operarios` hace fallback a `allowed.length > 0 ? allowed : operarios` (`56`), o si un `BODEGA`/`CAJERO` tiene `acceso_pos_caja = true` pero `acceso_comandas = false` (`46`: `Boolean(o.acceso_comandas || o.acceso_pos_caja || o.acceso_admin_total)`). En Comandera solo deben listar usuarios con `acceso_comandas === true || acceso_admin_total === true` (nunca `DOMICILIARIO` ni `SIN_ACCESO`).

#### B. Matriz Canónica Objetivo `(Tipo de Terminal × Perfil RBAC)`

| Perfil RBAC (`pos_cargos` + `permisos_override`) | En `CAJA_PRINCIPAL` y `CAJA_AUXILIAR` (100% Idénticas en UI y Permisos) | En `COMANDERO_PC` y `COMANDERO_ANDROID` (100% Idénticas en Reglas de Salón) |
| :--- | :--- | :--- |
| **`ADMIN` / `GESTOR`** (`acceso_admin_total: true`) | • **Post-login Desktop:** `ElianaDesktopHub` (o directo a `POS` si `startupScreen === 'POS_VENTAS'` y es dueño del turno).<br>• **Pestañas POS:** Todas (`F1`, `F2`, `Shift+F2`, `F9`, `F5`, `Cartera`, `Shift+F9`, `Shift+F4`, `Shift+F3`, `F3` editable, `F4` ajustable).<br>• **Capacidades:** Cobro `F12`, Cajón `F10`, `F7/F8`, Devoluciones/Anulación facturados, Anulación comandados (directa/auditada), **Consolidado Multicaja visible en Corte**, resolución directa de turno previo (`WP-BUG-02`), acceso directo sin PIN extra a `Configuración Terminal`, `Impresoras` y `Soporte y Diagnóstico` (`Ctrl+Shift+Alt+D`). | • **Ingreso:** Selector Mesero + PIN.<br>• **Aislamiento intacto:** Por defecto ve **solo los tickets abiertos a su propio nombre** (cero mezcla automática de mesas ajenas; consulta mesas de otros desde `F2` en modo Solo Lectura con `"Cerrar vista"`).<br>• **Capacidades de terminal:** **Cero cobro (`F12`), cero cajón (`F10`), cero domicilios/corte/cartera**.<br>• **Privilegio Admin en Comandera:** Puede autorizar anulación de ticket comandado y abrir `Ajustes de Terminal / Impresoras / Red` validando su PIN/clave (`verifyAdminSettingsAccess`). |
| **`CAJERO`** (`OPERATIVO_POS` con `acceso_pos_caja: true`, `acceso_libro_caja: true`, `acceso_admin_total: false`) | • **Post-login Desktop:** Directo a `POS` (sin Hub administrativo).<br>• **Pestañas POS:** `F1 Ventas`, `F2 Mesas`, `Shift+F2 Domicilios`, `F9 Pedidos CRM`, `F5 Ventas/Dev.`, `Cartera`, `Shift+F9 Clientes`, `Shift+F4 Corte`, `Shift+F3 Cocina`, `F3 Productos` (**solo consulta**, `canEditProducts = false`), `F4 Inventario` (**solo consulta**, `canAdjustInventory = false`).<br>• **Restricciones RBAC:** En Corte ve **solo su turno/caja** (`canViewAllCashRegistersInCut = false`); anular ticket facturado, forzar cierre de turno previo o abrir `Configuración Terminal / Impresoras` exige PIN/clave de `ADMIN`/`GESTOR`; `Soporte y Diagnóstico` (`Ctrl+Shift+Alt+D`) bloqueado salvo autorización Admin. | • Si además tiene `acceso_comandas: true`, opera igual que `MESERO` (solo sus tickets + consulta Solo Lectura en `F2`, sin cobro ni caja).<br>• Si `acceso_comandas: false`, no aparece en el selector de meseros de Comanderas. |
| **`BODEGA`** (`role: 'BODEGA'`, `acceso_costeo: true`, `acceso_ingreso_rapido: true`, `acceso_libro_caja: false`) | • **Post-login Desktop:** `ElianaDesktopHub` acotado a módulos de inventario/costeo (y `POS` solo si `acceso_pos_caja: true`).<br>• **Si entra a `POS`:** `F3 Productos` (consulta, sin editar precios salvo `acceso_admin_total`) y `F4 Inventario` (**con ajuste habilitado** `canAdjustInventory = true`); si `acceso_libro_caja: false`, se bloquean `F7/F8`, `Cartera`, devoluciones en efectivo y `Consolidado Multicaja`; `Configuración Terminal` exige PIN Admin. | • Solo aparece en selector de Comanderas si `acceso_comandas: true` en su cargo/override; de lo contrario bloqueado. |
| **`MESERO`** (`OPERATIVO_POS` con `acceso_comandas: true`, `acceso_pos_caja: false`) | • **Bloqueado para abrir/operar Caja:** `canUserAccessPath('/pos') === false` (`lib/rbacPermissions.ts:179`). Si intenta autenticarse en una Caja Desktop, recibe mensaje claro indicando que su perfil es exclusivo de Comandera de Salón (salvo que un Admin le active `acceso_pos_caja: true`). | • **Flujo principal:** Ingresa con PIN en `COMANDERO_PC` o `COMANDERO_ANDROID`.<br>• Ve **únicamente** sus tickets abiertos (`SALON_MESA` / `LLEVAR` creados por él).<br>• Desde `F2` / Mapa puede tocar mesa ajena para **Solo Lectura** (`Prefactura` permitida + botón `"Cerrar vista"`, cero mutación).<br>• Cero acceso a Domicilios, Cobro, Mover/Unir mesa, Ajustes o Diagnóstico (Ajustes pide PIN Admin). |
| **`COCINA`** (`acceso_comandas: true`, `acceso_pos_caja: false`, rol operativo KDS) | • Sin acceso a Caja (`/pos` bloqueado). Acceso a `/cocina` KDS si aplica. | • Puede abrir vista `Cocina (Kanban)` en `COMANDERO_PC` (`Shift+F3`) o `COMANDERO_ANDROID` (botón `Cocina`) para avanzar estados `ACTUALIZAR_ESTADO_COCINA`. |
| **`DOMICILIARIO` / `SIN_ACCESO`** (`es_domiciliario: true`, flags interactivos `false`) | • **Login interactivo bloqueado** (`hasAnyInteractiveAccess === false`); solo aparece en el selector de asignación de repartidor en `Shift+F2 Domicilios`. | • **Oculto** en selector de PIN de `COMANDERO_PC` y `COMANDERO_ANDROID`. |

---

### 1.4 Frente C — Inventario Exacto de Lógica Duplicada y Divergente (`Desktop` ↔ `Android APK`)

| # | Dominio de Negocio | Implementación actual en Desktop (`PosAppShell` / `hooks/pos/*`) | Implementación duplicada/divergente en Android (`ComanderoMobileApp` / `ComanderoOrderScreen`) | Fuente Única Pura en `lib/*` a Consolidar |
| :-: | :--- | :--- | :--- | :--- |
| **1** | **Permisos Efectivos (`Terminal × RBAC × Ticket`)** | Condicionales sueltos `isComanderoMode`, `rolTerminal === 'PRINCIPAL'`, `user?.role !== 'OPERATIVO_POS'`, `isForeignComanderoOrder` en `PosAppShell.tsx:358,3903,4972,6745`. | Props booleanas manuales `isForeignOrder`, `waiter.acceso_admin_total` y botones muertos en `ComanderoOrderScreen.tsx:107,177`. | **`lib/posTerminalCapabilities.ts`** → `resolveEffectivePosPermissions(...)` |
| **2** | **Titularidad y Visibilidad de Tickets + Solo Lectura** | `ordenesAbiertas[0]` auto-seleccionado (`PosAppShell.tsx:2135,2142`) + `ordenesAbiertasStrip` (`2221-2232`) + `isOrderOwnedByWaiter` con bypass `isAdmin`/`!owner` (`posMultiTerminal.ts:60-76`). | `misTicketsAbiertos` (`ComanderoTablesScreen.tsx:108-116`) + `isActiveOrderForeign` (`ComanderoMobileApp.tsx:1840-1844`) con el mismo bypass `isAdmin`/`!owner` y sin estado explícito de preview. | **`lib/posTicketVisibility.ts`** → `isTicketOwnedByWaiterStrict`, `resolveVisibleOpenTickets`, `cycleVisibleTicketId` |
| **3** | **Catálogo Dinámico (`pos_categorias`), `requiere_comanda` y Búsqueda `NxM`** | `PosAppShell.tsx:2195-2206` + `usePosOrderMutations.ts:112-117` (sí pasa `categorias` a `doesItemRequireKitchenComanda`). | `ComanderoLanState` (`comanderoLanClient.ts:50-62`) ignora `categorias`; `ComanderoOrderScreen.tsx:696-712` reimplementa filtro sin chips de `pos_categorias`; `ComanderoMobileApp.tsx:1372` llama `doesItemRequireKitchenComanda(it, state.productos)` **sin `categorias`**. | **`lib/posSharedOrderCore.ts`** → `filterPosCatalogProducts`, `buildDynamicCategoryChips`, `filterOrderKitchenItems` (exigiendo `categorias`) |
| **4** | **Reset Reactivo de `composerState` (Grupos 3 niveles) y `Menú del Día` (4 pasos)** | `PosAppShell.tsx:2607-2684` + `useMenuDelDiaFlow.ts:193-206` (dejan sucio `activeGroupProductId`/`catFiltro`/paso al anular último pendiente o cambiar mesero). | `ComanderoOrderScreen.tsx:260-334` copia casi línea por línea el `useEffect` de `PosAppShell.tsx:2647-2684` con sutiles diferencias de reset. | **`lib/posGroupComposerEngine.ts`** → `reconcileComposerStateWithPendingItems` + reset reactivo unificado en `hooks/pos/useMenuDelDiaFlow.ts` |
| **5** | **Consolidación de Ítems de Grupo y Mutaciones de Orden** | `usePosOrderMutations.ts:965-978` dispara 2 mutaciones separadas (`ACTUALIZAR_ITEM_PRECIO_CANTIDAD` + `ANULAR_ITEM_ORDEN`). | `ComanderoMobileApp.tsx:1022-1049` copia el mismo bloque de 2 mutaciones separadas + `handleAddGroupItems` (`836-952`) con `categoria: 'PLATOS'` quemada. | **`lib/posSharedOrderCore.ts`** → `buildAtomicGroupUpdatePayload` (con `merge_and_remove_item_id` en 1 solo roundtrip) |
| **6** | **Formateo de Tirillas `COMANDA` y `PRECUENTA`** | `usePosOrderMutations.ts:1830-1890, 1980-2040` y `PosAppShell.tsx:7119-7149` arman manualmente títulos (`COMANDA`/`COMANDA BARRA`/`COMANDA COCINA`, `PRECUENTA`) y agrupación `sortAndGroupMenuDelDiaItems`. | `ComanderoMobileApp.tsx:1414-1464` y `1528-1589` vuelven a construir manualmente el objeto `ThermalTicketData` de Comanda y Precuenta (con diferencias en `clienteNombre`, `notaGeneral` y `footer`). | **`lib/posSharedOrderCore.ts`** → `buildKitchenComandaThermalTicket`, `buildPrecuentaThermalTicket` |
| **7** | **Indicador Silencioso de 3 Estados y Enrutamiento Acciones/LAN** | `PosAppShell.tsx:4666` usa `resolveCashierSyncIndicatorState` (`posSyncDiagnostics.ts:53-84`) con tooltip quemado `"Caja Principal"`. | `comanderoTheme.ts:55-69` (`getTransportBadgeInfo`) usa etiquetas técnicas distintas (`Wi-Fi Local · IP`, `Conectado · Nube ELIANA`). | **`lib/posSyncDiagnostics.ts`** (`resolveSilentSyncIndicatorState` multi-terminal) + **`lib/posLanRouting.ts`** (tabla canónica de acciones y estrategia LAN-First) |

---

## 2. ARQUITECTURA DE NÚCLEO ÚNICO (CONTRATOS PUROS EN `lib/*` — CERO `next/*`, CERO REACT)

### 2.1 `lib/posTerminalCapabilities.ts` — Motor Declarativo Único `(TerminalKind × Usuario RBAC × Contexto Ticket)`

```ts
// lib/posTerminalCapabilities.ts
import { resolveEffectivePermissions, type CargoPermissions } from '@/lib/rbacPermissions';
import { normalizePoliticaAnulacion, type PoliticaAnulacionComandados, type RolTerminal } from '@/lib/posConfig';

export type PosTerminalKind =
  | 'CAJA_PRINCIPAL'
  | 'CAJA_AUXILIAR'
  | 'COMANDERO_PC'
  | 'COMANDERO_ANDROID';

export interface PosActorIdentity {
  id?: string | null;
  username?: string | null;
  name?: string | null;
  role?: string | null;
  cargoArea?: string | null;
  permissions?: Partial<CargoPermissions> | null;
  override?: Partial<CargoPermissions> | null;
  isSettingsAdminAuthorized?: boolean; // true tras validar verifyAdminSettingsAccess (PIN/clave Admin temporal)
}

export interface EffectivePosPermissionsInput {
  terminalKind: PosTerminalKind;
  actor: PosActorIdentity | null;
  isForeignReadOnlyTicket?: boolean;
  politicaAnulacionComandados?: PoliticaAnulacionComandados | string | null;
  habilitaMesas?: boolean;
  habilitaDomicilios?: boolean;
  habilitaComandasCocina?: boolean;
}

export interface EffectivePosPermissions {
  terminalKind: PosTerminalKind;
  cargoPermissions: CargoPermissions;
  isCashRegister: boolean;              // true en CAJA_PRINCIPAL y CAJA_AUXILIAR (100% idénticas en UI/negocio)
  isComandero: boolean;                 // true en COMANDERO_PC y COMANDERO_ANDROID
  isFullAdminUser: boolean;             // cargoPermissions.acceso_admin_total === true

  // Eje Infraestructura (ÚNICA diferencia entre CAJA_PRINCIPAL y CAJA_AUXILIAR):
  hostsLocalLanStore4545: boolean;      // true SOLO en CAJA_PRINCIPAL
  drainsLanOutboxToCloud: boolean;      // true SOLO en CAJA_PRINCIPAL
  usesPrimaryLanBusFirst: boolean;      // true en CAJA_AUXILIAR, COMANDERO_PC y COMANDERO_ANDROID
  mirrorsHotCatalogToLan4545: boolean;  // true en CAJA_PRINCIPAL y CAJA_AUXILIAR (cuando :4545 es alcanzable)

  // Acceso al terminal y navegación post-login:
  canOperateThisTerminal: boolean;      // Caja exige acceso_pos_caja||acceso_admin_total; Comandera exige acceso_comandas||acceso_admin_total
  canAccessDesktopHub: boolean;         // isCashRegister && (acceso_admin_total || role === 'BODEGA')

  // Capacidades de Módulos y Operaciones (CAJA_PRINCIPAL === CAJA_AUXILIAR para el mismo usuario RBAC):
  canRequireCashShift: boolean;
  canChargeAndInvoiceF12: boolean;
  canOpenCashDrawerF10: boolean;
  canPerformCashCutShiftF4: boolean;
  canViewAllCashRegistersInCut: boolean;// isCashRegister && isFullAdminUser (JAMÁS por rolTerminal === 'PRINCIPAL')
  canDirectForceCloseOrphanShift: boolean; // isCashRegister && isFullAdminUser
  canManageCashFlowF7F8: boolean;       // isCashRegister && (acceso_libro_caja || isFullAdminUser)
  canManageCreditsPortfolio: boolean;   // isCashRegister && (acceso_libro_caja || isFullAdminUser)
  canManageClientsModule: boolean;      // isCashRegister && (acceso_pos_caja || isFullAdminUser)
  canManageSalesAndReturnsF5: boolean;  // isCashRegister && (acceso_pos_caja || acceso_libro_caja || isFullAdminUser)
  canManageCrmOrdersF9: boolean;        // isCashRegister && (acceso_pos_caja || isFullAdminUser)
  canManageCounterAndDelivery: boolean; // isCashRegister && habilitaDomicilios (false en TODA Comandera)
  canCreateCounterTakeoutInMesas: boolean; // true en Cajas; en Comandera solo botón propio "Para Llevar" con mesero sellado
  canManageManualTableState: boolean;   // true en Cajas, false en Comanderas
  canTransferOrMergeTables: boolean;    // true en Cajas, false en Comanderas
  canViewProductsModuleF3: boolean;     // isCashRegister
  canEditProductsCatalog: boolean;      // isCashRegister && isFullAdminUser
  canViewInventoryModuleF4: boolean;    // isCashRegister
  canAdjustInventoryStock: boolean;     // isCashRegister && (isFullAdminUser || acceso_costeo || acceso_ingreso_rapido)
  canCancelCommandedWithAudit: boolean; // isCashRegister && normalizePoliticaAnulacion(...) === 'CAJA_CON_AUDITORIA' (idéntico en PRINCIPAL y AUXILIAR)
  canScanLanPrinters: boolean;          // isCashRegister || isSettingsAdminAuthorized

  // Ajustes de Terminal, Impresoras y Soporte Técnico:
  requiresAdminPinForTerminalSettings: boolean; // !isFullAdminUser && !isSettingsAdminAuthorized (aplica en Cajas Y Comanderas)
  canOpenTerminalAndPrinterSettings: boolean;   // isFullAdminUser || isSettingsAdminAuthorized
  canAccessSupportDiagnostics: boolean;         // isFullAdminUser || isSettingsAdminAuthorized (protege también Ctrl+Shift+Alt+D)

  // Visibilidad de tickets y sesión:
  ticketVisibilityScope: 'ALL_OPEN_ORDERS' | 'OWNED_PLUS_EXPLICIT_PREVIEW';
  requiresWaiterPinPerSession: boolean;
  primaryLogoutShortcut: 'ALT+L' | 'F4'; // Un único botón en header; cero duplicados
  canUnbindOrExitTerminalFromHeader: boolean; // false en Comanderas (evita clearTerminalBinding accidental)

  // Permisos sobre el ticket activo (bloqueo hermético en Solo Lectura):
  isReadOnlyTicketView: boolean;
  canMutateActiveTicket: boolean;
  canAddCatalogOrGroupItems: boolean;
  canEditOrDeleteTicketItems: boolean;
  canCancelActiveTicket: boolean;
  canSendKitchenComandaF6: boolean;
  canRequestPrecuentaAltP: boolean;
}

export function derivePosTerminalKind(params: {
  rolTerminal?: RolTerminal | string | null;
  isAndroidApk?: boolean;
}): PosTerminalKind;

export function resolveEffectivePosPermissions(
  input: EffectivePosPermissionsInput
): EffectivePosPermissions;
```

**Invariante matemático verificable por test:** Para cualquier `actor` y `ticketContext`, `resolveEffectivePosPermissions({ ...ctx, terminalKind: 'CAJA_PRINCIPAL' })` y `resolveEffectivePosPermissions({ ...ctx, terminalKind: 'CAJA_AUXILIAR' })` son **bit-a-bit idénticos en todos los campos operativos, de UI y RBAC**, difiriendo **únicamente** en `terminalKind`, `hostsLocalLanStore4545`, `drainsLanOutboxToCloud` y `usesPrimaryLanBusFirst`.

---

### 2.2 `lib/posTicketVisibility.ts` — Aislamiento Estricto de Tickets por Mesero (Compartido PC + Android)

```ts
// lib/posTicketVisibility.ts
export interface AuthenticatedWaiterIdentity {
  id?: string | null;
  username?: string | null;
  nombre: string;
}

export interface TicketOwnershipRecord {
  id: string;
  estado?: string | null;
  canal_venta?: string | null;
  mesa_numero?: number | null;
  mesero_id?: string | null;
  mesero_nombre?: string | null;
  creado_por_usuario?: string | null;
  cajero_nombre?: string | null;
}

export function isTicketOwnedByWaiterStrict(
  order: TicketOwnershipRecord | null | undefined,
  waiter: AuthenticatedWaiterIdentity | null | undefined
): boolean;

export function resolveVisibleOpenTickets<T extends TicketOwnershipRecord>(input: {
  openOrders: ReadonlyArray<T>;
  visibilityScope: 'ALL_OPEN_ORDERS' | 'OWNED_PLUS_EXPLICIT_PREVIEW';
  activeWaiter: AuthenticatedWaiterIdentity | null;
  currentActiveOrderId: string | null;
  explicitForeignPreviewOrderId: string | null;
}): {
  ownedOrders: T[];
  visibleStripOrders: T[];
  nextActiveOrderId: string | null;
  nextExplicitForeignPreviewOrderId: string | null;
  isActiveOrderForeignReadOnly: boolean;
};

export function cycleVisibleTicketId<T extends { id: string }>(
  visibleStripOrders: ReadonlyArray<T>,
  currentActiveOrderId: string | null,
  delta: 1 | -1
): string | null;
```

**Reglas cerradas:**
1. **Cero bypass por `isAdmin` y cero apropiación de `!owner`:** En Comanderas, un ticket solo pertenece al usuario activo si coincide por `mesero_id` o por nombre/username normalizado en `mesero_nombre` (o `creado_por_usuario` únicamente cuando `mesero_nombre` está vacío y no es una venta de Caja sin mesero). Aunque `ADMIN` inicie sesión con su PIN en una Comandera, su vista limpia inicial muestra solo los tickets abiertos por él.
2. **Cero auto-selección de tickets ajenos:** Si `LUCERO` inicia sesión y `ownedOrders` está vacío, `nextActiveOrderId = null` y `visibleStripOrders = []` (jamás toma `openOrders[0]` de `MARIA`).
3. **Preview Solo Lectura temporal y explícito:** Solo al seleccionar una mesa ocupada ajena desde `F2` (PC) o desde el mapa `ComanderoTablesScreen` (Android) se asigna `explicitForeignPreviewOrderId = mesaOrder.id`. Al pulsar `"Cerrar vista"`, `Esc`, cambiar a un ticket propio, crear ticket o cerrar sesión de mesero, `explicitForeignPreviewOrderId` se limpia a `null`.

---

### 2.3 `lib/posLanRouting.ts` — Tabla Canónica de Acciones POS y Bus LAN-First Coherente (`:4545` + Cloud)

```ts
// lib/posLanRouting.ts
export const CANONICAL_POS_ACTIONS: ReadonlySet<string>;
export const EPHEMERAL_NO_OUTBOX_ACTIONS: ReadonlySet<string>; // PROBAR_IMPRESION_TERMINAL, ENCOLAR_IMPRESION_COMANDA, CONFIRMAR_IMPRESION_REMOTA
export const CLOUD_ONLY_CATALOG_ADMIN_ACTIONS: ReadonlySet<string>; // GUARDAR_PRODUCTO_POS, ELIMINAR_PRODUCTO_POS, AJUSTAR_INVENTARIO_POS, GUARDAR_COMPUESTO_PRODUCTO, GUARDAR_SUGERENCIA_MENU_DIA, GUARDAR_OPCIONES_MENU_DIA, GUARDAR_GRUPO_CONFIGURABLE, CONVERTIR_O_REVERTIR_GRUPO, TOMAR_PEDIDO_CRM_EN_CAJA

export function normalizePosActionAlias(rawAction: string): string;
// Mapea:
// ELIMINAR_ITEM_PENDIENTE -> ANULAR_ITEM_ORDEN (modo pendiente)
// ACTUALIZAR_CANTIDAD -> ACTUALIZAR_ITEM_PRECIO_CANTIDAD
// AVANZAR_KDS_COCINA -> ACTUALIZAR_ESTADO_COCINA
// MARCAR_IMPRESION_REMOTA -> CONFIRMAR_IMPRESION_REMOTA
// ANULAR_ORDEN -> ANULAR_ORDEN_COMPLETA
// ESTADO_MANUAL_MESA -> CAMBIAR_ESTADO_MANUAL_MESA

export function resolveTerminalBusStrategy(params: {
  usesPrimaryLanBusFirst: boolean; // true en CAJA_AUXILIAR y COMANDERO_PC
  lanHostReachable: boolean;
  isCloudOnline: boolean;
  action?: string;
}): 'LAN_PRIMARY_4545' | 'CLOUD_DIRECT' | 'LOCAL_OFFLINE_QUEUE';
```

**Cómo elimina el split-brain entre `CAJA_PRINCIPAL` y `CAJA_AUXILIAR`:**
- Mientras `effectiveLanHost` (`CAJA_PRINCIPAL :4545`) esté alcanzable en la subred local (`lanHostReachable === true`), `CAJA_AUXILIAR` y `COMANDERO_PC` mantienen **siempre activa** la suscripción `lanWaitChange` (<25ms) y envían sus mutaciones operativas POS (`ABRIR_O_AGREGAR_ORDEN`, `ACTUALIZAR_ITEM_GRUPO_ORDEN`, `ENVIAR_COMANDA`, `FACTURAR_ORDEN`, `CAMBIAR_CANAL_ORDEN`, etc.) a `POST /lan/action` en `:4545` (`CAJA_PRINCIPAL` aplica en RAM+SQLite en `<5ms`, notifica a todas las terminales vía `lanVersion` y drena a Cloud en `SYNC_OUTBOX_BATCH`).
- Si `CAJA_PRINCIPAL` está apagada o en otra red (`lanHostReachable === false`) pero hay internet, `resolveTerminalBusStrategy` conmuta limpiamente a `'CLOUD_DIRECT'` (`posFetch('/api/pos')`). Las acciones administrativas de catálogo (`CLOUD_ONLY_CATALOG_ADMIN_ACTIONS`) van directo a `'CLOUD_DIRECT'` y al responder ejecutan `lanSyncSnapshot(effectiveLanHost, patch)` tanto desde `CAJA_PRINCIPAL` como desde `CAJA_AUXILIAR`.

---

### 2.4 `lib/posSharedOrderCore.ts` (+ extensiones en `lib/posGroupComposerEngine.ts` y `lib/posSyncDiagnostics.ts`) — Núcleo Único Desktop ↔ Android

1. **`filterPosCatalogProducts` y `buildDynamicCategoryChips` (`lib/posSharedOrderCore.ts`):** Filtrado unificado por `pos_categorias` dinámicas, pestañas raíz (`TODAS` / `MENU_DEL_DIA` / `GRUPOS`) y `parseSearchShortcut` (`NxM`, códigos rápidos), consumido tanto por `PosAppShell.tsx` como por `ComanderoOrderScreen.tsx`.
2. **`filterPendingAndCommandedKitchenItems` (`lib/posSharedOrderCore.ts`):** Envoltorio obligatorio sobre `doesItemRequireKitchenComanda(item, productos, categorias)` garantizando que `pos_categorias.requiere_comanda` se respete idéntico en PC y Android.
3. **`reconcileComposerStateWithPendingItems` (`lib/posGroupComposerEngine.ts`):** Función pura única invocada por `PosAppShell.tsx` y `ComanderoOrderScreen.tsx` que limpia `queueInstanceIds`, `activeGroupInstanceId`, `activeGroupProductId`, `activeCategoryId` y regresa `rootTab`/`catFiltro` a `'TODAS'` cuando una orden cambia, se comanda/factura/anula, cambia el mesero o sus ítems pendientes del grupo quedan en `0` tras snapshot `:4545`.
4. **`buildAtomicGroupConsolidationPayload` (`lib/posSharedOrderCore.ts`):** Genera un único payload `ACTUALIZAR_ITEM_GRUPO_ORDEN` (con `merge_and_remove_item_id` opcional) eliminando la doble petición `ACTUALIZAR_ITEM_PRECIO_CANTIDAD` + `ANULAR_ITEM_ORDEN` en Desktop y Android.
5. **`buildKitchenComandaThermalTicket` y `buildPrecuentaThermalTicket` (`lib/posSharedOrderCore.ts`):** Constructores puros únicos para el layout térmico de `COMANDA` (`COMANDA COCINA` / `COMANDA BARRA` / `COMANDA`) y `PRECUENTA`, usados por `usePosOrderMutations.ts`, `PosAppShell.tsx` y `ComanderoMobileApp.tsx`.
6. **`resolveSilentSyncIndicatorState` (`lib/posSyncDiagnostics.ts`):** Unifica el indicador silencioso de 3 estados (`En línea` / `Sincronizando` / `Modo local`) parametrizado con `terminalLabel` para `CAJA_PRINCIPAL`, `CAJA_AUXILIAR`, `COMANDERO_PC` y `COMANDERO_ANDROID` (reemplazando `getTransportBadgeInfo` técnico en la cabecera móvil y dejando la IP/transporte solo en el modal de Ajustes Admin).

---

## 3. PLAN ATÓMICO EJECUTABLE POR HELIUM MEDIUM (`WP-PAR-01` A `WP-PAR-05`)

### `WP-PAR-01` — Paridad Total de Acciones (`route.ts` + `LanStore :4545` + `comandero-bridge`) y Bus LAN-First Coherente (`lib/posLanRouting.ts`)
- **Objetivo:** Erradicar el error `"Acción POS no reconocida"` (`HTTP 400`) en todos los módulos (incluyendo Domicilios, KDS, Impresión Remota y Grupos) y eliminar el split-brain de lectura/escritura entre `CAJA_PRINCIPAL`, `CAJA_AUXILIAR` y `COMANDERO`.
- **Archivos exactos a crear / modificar:**
  1. `lib/posLanRouting.ts` *(nuevo)* — Definir `CANONICAL_POS_ACTIONS`, `EPHEMERAL_NO_OUTBOX_ACTIONS`, `CLOUD_ONLY_CATALOG_ADMIN_ACTIONS`, `normalizePosActionAlias` y `resolveTerminalBusStrategy` (cero `next/*`, cero React).
  2. `app/api/pos/route.ts` —
     - Normalizar al inicio del `POST` (y dentro del loop `SYNC_OUTBOX_BATCH` en `5861`) los alias retrocompatibles: `ELIMINAR_ITEM_PENDIENTE` → anulación de pendiente (`2444`), `ACTUALIZAR_CANTIDAD` → `ACTUALIZAR_ITEM_PRECIO_CANTIDAD` (`4208`), `AVANZAR_KDS_COCINA` → `ACTUALIZAR_ESTADO_COCINA` (`4451`), `MARCAR_IMPRESION_REMOTA` → `CONFIRMAR_IMPRESION_REMOTA` (`5849`, aceptando `{ id }` singular además de `{ ids }`), `ANULAR_ORDEN` → `ANULAR_ORDEN_COMPLETA` (`3866`), `ESTADO_MANUAL_MESA` → `CAMBIAR_ESTADO_MANUAL_MESA`, y `PROBAR_IMPRESION_TERMINAL` → no-op idempotente `200 OK`.
     - Implementar el handler faltante `ACTUALIZAR_ESTADO_DOMICILIO` (`EN_PREPARACION` / `EN_RUTA` / `ENTREGADO`, sincronizando `syncCrmOrderLifecycle`) usado por `PosAppShell.tsx:6580,6583`.
     - Soportar `merge_and_remove_item_id` atómico dentro de `ACTUALIZAR_ITEM_GRUPO_ORDEN` (`2321`).
  3. `src-tauri/src/main.rs` —
     - En `ABRIR_O_AGREGAR_ORDEN` (`7501`), insertar `extra_resp.insert("items", items_array)` desde `result_orden` para mapear `tempItemId -> realItemId` en LAN.
     - En `ACTUALIZAR_ITEM_GRUPO_ORDEN` (`7825`), pasar `Some(&persisted_id_map)` a `apply_update_group_item_on_root`, reutilizar `Self::item_group_instance_id` en `6226-6239` y soportar `merge_and_remove_item_id` atómico en una sola transacción sobre `root`.
     - Eliminar la rama duplicada e incompleta `else if action == "CAMBIAR_ESTADO_MANUAL_MESA"` en `main.rs:7879-7895` para que ejecute el handler completo de `main.rs:8556-8619` (aceptando `motivo` o `motivo_estado`, y alias `ESTADO_MANUAL_MESA`).
     - Normalizar `AVANZAR_KDS_COCINA` → `ACTUALIZAR_ESTADO_COCINA`, manejar localmente sin encolar en `sync_outbox` las acciones efímeras (`PROBAR_IMPRESION_TERMINAL`, `ENCOLAR_IMPRESION_COMANDA`, `CONFIRMAR_IMPRESION_REMOTA`, `MARCAR_IMPRESION_REMOTA`) y **validar contra whitelist explícita** antes de `db.enqueue_outbox` (`8765`) para impedir envenenamiento de cuarentena.
  4. `app/api/pos/comandero-bridge/route.ts` —
     - Implementar `APLICAR_RECARGO_MENU_DIA` (paridad con `app/api/pos/route.ts:4508`).
     - Aceptar `ACTUALIZAR_ESTADO_COCINA` como alias de `AVANZAR_KDS_COCINA` (`1141`).
     - En `ENVIAR_COMANDA` (`1130-1133`), pasar `p_nota_general: sanitizeNote(body.nota_general ?? body.nota_comanda_general ?? '')` en lugar de `''` quemado.
     - Soportar `merge_and_remove_item_id` en `ACTUALIZAR_ITEM_GRUPO_ORDEN` (`739`).
  5. `components/pos/PosAppShell.tsx` (`999-1195, 1235-1322, 1324-1540`) —
     - Integrar `resolveTerminalBusStrategy`: en `CAJA_AUXILIAR` y `COMANDERO_PC`, mantener sonda ligera de alcanzabilidad a `effectiveLanHost :4545`, activar `lanWaitChange` siempre que `:4545` esté alcanzable (incluso con `isOnline === true`), leer estado coherente de `:4545` cuando tenga `pendingOps > 0` o actúe como bus primario, enrutar mutaciones operativas vía `lanPostAction` con fallback transparente a `posFetch('/api/pos')` si `:4545` no responde, y habilitar `pushHotCatalogMirrorToLan` también desde `CAJA_AUXILIAR`.
  6. `tests/posActionParityAndLanRouting.test.ts` *(nuevo)* — Tests unitarios verificando todos los alias de acciones, no-envenenamiento de outbox y selección de estrategia LAN-First vs Cloud.
- **Criterios de verificación:** `cargo check --manifest-path src-tauri/Cargo.toml`, `npx tsc --noEmit` y `npx vitest run tests/posActionParityAndLanRouting.test.ts`.

---

### `WP-PAR-02` — Motor Declarativo `(Terminal × RBAC)` (`lib/posTerminalCapabilities.ts`), Paridad 100% `PRINCIPAL` = `AUXILIAR` y Saneamiento UI/RBAC en Escritorio
- **Objetivo:** Gobernar todo `PosAppShell`, sus sub-vistas y hooks desde `resolveEffectivePosPermissions`, garantizando identidad 100% entre `CAJA_PRINCIPAL` y `CAJA_AUXILIAR`, cumplimiento estricto de RBAC (`pos_cargos` + `permisos_override`) y eliminación de botones/atajos duplicados o filtrados en `COMANDERO_PC`.
- **Archivos exactos a crear / modificar:**
  1. `lib/posTerminalCapabilities.ts` *(nuevo)* — Implementar `derivePosTerminalKind` y `resolveEffectivePosPermissions` cubriendo los 7 perfiles RBAC × 4 tipos de terminal × contexto Solo Lectura.
  2. `lib/posConfig.ts` (`72-84`), `lib/posApiClient.ts` (`608-613`), `lib/posPeripheralManager.ts` (`644`) y `components/pos/PosTerminalSettingsModal.tsx` (`378-415`) — Eliminar toda discriminación `SECUNDARIA` vs `PRINCIPAL` en `canCancelCommandedWithAudit` y en `scanLanPrinters()` `:9100`.
  3. `components/pos/PosInventoryModule.tsx` — Agregar prop opcional `canAdjustInventory?: boolean` (default `true`) que oculta/deshabilita el formulario de ajuste/merma para roles de solo consulta (`CAJERO` sin permisos de bodega/admin).
  4. `components/pos/PosAppShell.tsx` y `hooks/pos/usePosKeyboardNavigation.ts` —
     - Calcular `perms = resolveEffectivePosPermissions(...)` y reemplazar `canEditProducts` (`358`), `canViewAllCajas` (`6745` → `perms.canViewAllCashRegistersInCut`), `navModules` (`3883-3918`), `secondaryNavModules` (`3920-3935`), botones `F7`/`F8`/`Cartera` (`5127-5141`) y guardas de modales `PosCheckoutModal` (`6833`), `PosManualDrawerModal` (`7013`) y `PosCashFlowModal` (`7220`).
     - **Blindaje RBAC de Ajustes y Diagnóstico:** Exigir `verifyAdminSettingsAccess` (`requestSupervisorPin`) al abrir `Configuración Terminal` (`4972`) cuando `perms.requiresAdminPinForTerminalSettings === true` (tanto en `CAJA_PRINCIPAL`/`CAJA_AUXILIAR` para cajeros no-admin como en `COMANDERO_PC`), y proteger `Ctrl+Shift+Alt+D` (`3987`) con `if (!perms.canAccessSupportDiagnostics) return;`.
     - **Cierre de fugas en `COMANDERO_PC`:** Ocultar pestaña `DOMICILIOS (Shift+F2)` (`!perms.canManageCounterAndDelivery`), ocultar botón `Estado` manual en tarjetas de `MESAS (F2)` (`6415`), cambiar `Venta Mostrador` en `MESAS` de Comandera a `+ Pedido Para Llevar` sellando `mesero_nombre = activeWaiter.nombre_cajero`, eliminar el botón duplicado `ALT+L Cerrar Sesión` (`4807-4818`) en Comandera (dejando un único botón `F4 Cerrar Sesión` con alias de teclado `Alt+L`), ocultar botón `Salir` (`4820`) en Comandera para no disparar `clearTerminalBinding()`, eliminar el segundo botón OTA duplicado (`4791-4805`) y dejar un único botón `F6` en el footer (`6113` vs `6150`).
  5. `pos-desktop/main.tsx` (`360-366, 464-510, 541-559`) — Cambiar `MARCAR_IMPRESION_REMOTA` a `CONFIRMAR_IMPRESION_REMOTA` (`ids: [job.id]`), bloquear login en Caja si `!perms.canOperateThisTerminal` (ej. `MESERO`/`DOMICILIARIO` sin `acceso_pos_caja`) con mensaje claro, y evitar `clearTerminalBinding()` en logout operativo.
  6. `tests/posTerminalCapabilitiesRbac.test.ts` *(nuevo)* — Matriz exhaustiva probando `CAJA_PRINCIPAL === CAJA_AUXILIAR` para los 7 roles RBAC, overrides de `pos_cargos`, bloqueo de consolidado multicaja a `CAJERO` en `CAJA_PRINCIPAL`, y bloqueo de Domicilios/Cobro/Diagnóstico en `COMANDERO`.
- **Criterios de verificación:** `npx tsc --noEmit` y `npx vitest run tests/posTerminalCapabilitiesRbac.test.ts`.

---

### `WP-PAR-03` — Aislamiento Estricto de Tickets por Mesero (`lib/posTicketVisibility.ts`) y Modo Solo Lectura Hermético con `"Cerrar vista"` (PC + Android)
- **Objetivo:** Erradicar la fuga de tickets entre meseros (`LUCERO` jamás ve abierto por defecto un ticket de `MARIA`, ni siquiera si quien entra a la Comandera tiene rol `ADMIN`, ni tickets `Mostrador` de Caja sin mesero) y blindar al 100% la consulta temporal Solo Lectura desde `F2` / Mapa.
- **Archivos exactos a crear / modificar:**
  1. `lib/posTicketVisibility.ts` *(nuevo)* — Implementar `isTicketOwnedByWaiterStrict`, `resolveVisibleOpenTickets` y `cycleVisibleTicketId` (cero `next/*`, cero React).
  2. `lib/posMultiTerminal.ts` (`60-124`) — Alinear `isOrderOwnedByWaiter` y `filterOwnedOpenOrders` con `isTicketOwnedByWaiterStrict` para eliminar el bypass `if (!owner) return true` y evitar que `isAdmin` mezcle tickets en tiras de Comandera.
  3. `components/pos/PosAppShell.tsx`, `hooks/pos/usePosOrderMutations.ts` y `hooks/pos/usePosKeyboardNavigation.ts` —
     - Incorporar `explicitForeignPreviewOrderId` (activado únicamente al abrir una mesa ocupada ajena desde `MESAS (F2)` en `COMANDERO_PC`).
     - Reemplazar `ordenActiva` (`2134-2146`) y `ordenesAbiertasStrip` (`2221-2232`) por `resolveVisibleOpenTickets(...)` (cero auto-selección de `ordenesAbiertas[0]` ajena; estado vacío limpio si el mesero no tiene cuentas abiertas).
     - Renderizar banner destacado `"MODO SOLO LECTURA · Mesa de <MESERO>"` con botón `"Cerrar vista"` (`Esc`) que limpia `explicitForeignPreviewOrderId` y regresa a los tickets propios.
     - Bloquear con `!perms.canMutateActiveTicket` todos los controles de escritura en JSX (`Borrar Art. DEL` en `5131`, `Eliminar SHIFT+DEL` en `5450, 6133`, `-`/`+`/`Nota`/`Trash2` en `5604-5648, 5804-5848`, buscador `Agregar` en `5006`, panel derecho catálogo/grupos en `5868`), atajos (`F6`, `Del`, `Shift+Del`, `+`, `-`, `F11`, `Ins` en `usePosKeyboardNavigation.ts`) y handlers (`handleAgregarProducto`, `handleInsertarItemsGrupo`, `handleActualizarItemGrupoOrden`, `handleCambiarCantidadItem`, `handleAnularItem`, `handleEliminarTicket`, `ACTUALIZAR_NOTA_ITEM`).
     - Ciclar `handleCambiarTicketDireccion` (`2775-2792`) con `cycleVisibleTicketId` solo sobre `visibleStripOrders`, y limpiar `ordenActivaId`, `activeOrdenIdSyncRef.current` y `explicitForeignPreviewOrderId` al cerrar sesión o cambiar de mesero (`3952`, `4074`).
  4. `components/comandero/ComanderoPinScreen.tsx`, `components/comandero/ComanderoTablesScreen.tsx`, `components/comandero/ComanderoMobileApp.tsx` y `components/comandero/ComanderoOrderScreen.tsx` —
     - En `ComanderoPinScreen.tsx:43-57`, listar únicamente operarios activos con `acceso_comandas === true || acceso_admin_total === true` y `!es_domiciliario` (sin fallback a todos los `operarios`).
     - Usar `resolveVisibleOpenTickets` / `isTicketOwnedByWaiterStrict` en `"Mis Tickets"` (`ComanderoTablesScreen.tsx:108-116`) y en `isForeignOrder` (`ComanderoMobileApp.tsx:1840-1844`, sin pasar `acceso_admin_total` como bypass de propiedad).
     - En `ComanderoOrderScreen.tsx:800-817, 889-959, 1600`, añadir botón explícito `"Cerrar vista"` junto a `Prefactura` en el banner `MODO SOLO LECTURA`, ocultar/bloquear buscador, multiplicadores `x1..x5`, pestañas `TODAS/MENÚ DEL DÍA/GRUPOS` y `showMobilePrincipioPicker` cuando `isForeignOrder === true`, y proteger los handlers de mutación en `ComanderoMobileApp.tsx` cuando la orden activa sea ajena.
  5. `tests/posTicketVisibilityAndReadOnly.test.ts` *(nuevo)* — Casos `LUCERO` vs `MARIA`, usuario `ADMIN` en Comandera sin mezcla por defecto, orden `Mostrador` de Caja oculta en Comandera, ciclo de flechas aislado, apertura explícita Solo Lectura desde `F2` y retorno limpio con `"Cerrar vista"` / logout.
- **Criterios de verificación:** `npx tsc --noEmit` y `npx vitest run tests/posTicketVisibilityAndReadOnly.test.ts`.

---

### `WP-PAR-04` — Consolidación del Núcleo Compartido Desktop ↔ Android (`lib/posSharedOrderCore.ts`, Reset Grupos/Menú, Tirillas, UI Silenciosa y Ajustes Admin en APK)
- **Objetivo:** Eliminar la duplicación de reglas de negocio entre `PosAppShell` / `hooks/pos/*` y `ComanderoMobileApp` / `ComanderoOrderScreen` para que cualquier ajuste en el núcleo POS se herede automáticamente en Escritorio y Android APK.
- **Archivos exactos a crear / modificar:**
  1. `lib/posSharedOrderCore.ts` *(nuevo)* — Extraer funciones puras compartidas (cero `next/*`, cero React):
     - `buildDynamicCategoryChips` y `filterPosCatalogProducts` (`pos_categorias` + `parseSearchShortcut`).
     - `filterOrderKitchenItems` (envolviendo `doesItemRequireKitchenComanda(item, productos, categorias)`).
     - `buildAtomicGroupConsolidationPayload` (`ACTUALIZAR_ITEM_GRUPO_ORDEN` con `merge_and_remove_item_id`).
     - `buildKitchenComandaThermalTicket` y `buildPrecuentaThermalTicket` (mismos títulos, agrupación `sortAndGroupMenuDelDiaItems` y metadatos en PC y Android).
  2. `lib/posGroupComposerEngine.ts` y `hooks/pos/useMenuDelDiaFlow.ts` —
     - Añadir `reconcileComposerStateWithPendingItems` en `lib/posGroupComposerEngine.ts` y consumirse tanto desde `PosAppShell.tsx:2607-2684` como desde `ComanderoOrderScreen.tsx:260-334`, garantizando reset total (`activeGroupProductId: null`, `activeCategoryId: null`, `rootTab: 'TODAS'`) al quedar `0` pendientes del grupo, comandar, anular o cambiar orden/mesero.
     - En `hooks/pos/useMenuDelDiaFlow.ts:193-215`, resetear automáticamente `menuDiaStep = 'PROTEINA'`, `menuDiaCompleted = {}` y `activeMenuGroupIdRef = null` cuando los ítems pendientes del `activeMenuGroupIdRef` desaparezcan de `itemsActivos` o cambie el operador activo.
  3. `lib/posSyncDiagnostics.ts` y `components/comandero/comanderoTheme.ts` —
     - Extender `resolveCashierSyncIndicatorState` (alias `resolveSilentSyncIndicatorState`) con `terminalLabel?: string` y adaptador `resolveComanderoSyncIndicatorState(transportMode, isSyncing, terminalLabel)` para que `CAJA_PRINCIPAL`, `CAJA_AUXILIAR`, `COMANDERO_PC` y `COMANDERO_ANDROID` muestren exactamente los mismos 3 estados silenciosos (`En línea` / `Sincronizando` / `Modo local`) sin jerga de IPs en operación normal.
  4. `lib/comanderoLanClient.ts`, `components/comandero/ComanderoMobileApp.tsx`, `components/comandero/ComanderoOrderScreen.tsx`, `components/comandero/ComanderoPinScreen.tsx` y `components/comandero/ComanderoTablesScreen.tsx` —
     - Preservar `categorias?: PosCategoria[]` en `ComanderoLanState` (`comanderoLanClient.ts:50-62` y `normalizeStatePayload`), hidratarlo en `ComanderoMobileApp.tsx:98-103,239-258`, mostrar chips dinámicos de `pos_categorias` bajo `TODAS` en `ComanderoOrderScreen.tsx` (igual que en Desktop) y pasar `state.categorias` a `filterOrderKitchenItems`.
     - Reemplazar en `usePosOrderMutations.ts` y `ComanderoMobileApp.tsx` la consolidación de 2 pasos por `buildAtomicGroupConsolidationPayload`, y los bloques duplicados de tickets térmicos por `buildKitchenComandaThermalTicket` / `buildPrecuentaThermalTicket`.
     - Unificar KDS móvil a `ACTUALIZAR_ESTADO_COCINA` (`ComanderoMobileApp.tsx:1782`) y eliminar código muerto `handleTransferMesa` / `handleUnirMesa` / `tableActionMode` + estado manual de mesa en Comandera (`ComanderoMobileApp.tsx:1662-1715, 1904, 1960-2012`; `ComanderoOrderScreen.tsx:102-103, 177`).
     - Habilitar en `ComanderoPinScreen.tsx` y `ComanderoTablesScreen.tsx` el acceso a Ajustes de Terminal / Impresoras / Red protegido obligatoriamente por modal PIN/contraseña Admin (`verifyAdminSettingsAccess` contra Online → `:4545/lan/verify-admin` → `state.operarios`, incluyendo también el botón `Ajustes de Red / Terminal` de `showWifiLockOverlay` en `ComanderoMobileApp.tsx:1949`).
  5. `tests/posSharedCoreDesktopAndroidParity.test.ts` *(nuevo)* — Tests probando identidad de filtrado `pos_categorias`, `requiere_comanda` dinámico, consolidación atómica de grupos, reset de `composerState`/`Menú del Día`, tirillas `COMANDA`/`PRECUENTA` e indicador silencioso de 3 estados entre Desktop y Android.
- **Criterios de verificación:** `npx tsc --noEmit` y `npx vitest run tests/posSharedCoreDesktopAndroidParity.test.ts`.

---

### `WP-PAR-05` — Suite Integral de Regresión, Actualización de `docs/PROJECT_CONTEXT.md` y Ejecución de las 6 Compuertas Obligatorias de Cierre
- **Objetivo:** Validar de punta a punta la paridad de los 11 módulos, la matriz `(Terminal × RBAC)` y los builds de Web, Desktop Tauri, Android APK y Rust `:4545`, dejando documentado el mapa vivo del repositorio.
- **Archivos exactos a crear / modificar:**
  1. `tests/posEndToEndEcosystemParity.test.ts` *(nuevo)* — Suite integral de regresión cruzando los 11 módulos × 4 tipos de terminal × 7 perfiles RBAC (flujo completo: apertura turno/resolución turno previo en `AUXILIAR`, creación orden con Menú del Día/Grupos, sync `:4545`, aislamiento `LUCERO`/`MARIA`, preview Solo Lectura con `"Cerrar vista"`, comanda/precuenta, domicilio, cobro `F12`, cartera/clientes y corte X/Z).
  2. `docs/PROJECT_CONTEXT.md` — Actualizar el mapa vivo documentando la arquitectura de Núcleo Único (`lib/posTerminalCapabilities.ts`, `lib/posTicketVisibility.ts`, `lib/posLanRouting.ts`, `lib/posSharedOrderCore.ts`) y el cierre de `WP-PAR-01..05`, manteniéndolo estrictamente **`< 350` líneas** y verificando `0` archivos `.sql` nuevos en `supabase/migrations/`.
- **Ejecución Obligatoria de las 6 Compuertas de Cierre:**
  1. **Compuerta 1 (`tsc` estricto):** `npm run typecheck` (`npx tsc --noEmit`) con `0` errores.
  2. **Compuerta 2 (`0` imports `next/*` y `0` exports no-HTTP en `route.ts`):** Verificación automatizada confirmando `0` imports `next/*` en `lib/*`, `hooks/pos/*`, `components/pos/*`, `components/comandero/*`, `components/admin-pos/*` y únicamente handlers HTTP válidos en `app/api/**/route.ts`.
  3. **Compuerta 3 (Unit Tests Vitest en `tests/`):** `npm run test:unit` con todas las suites nuevas (`WP-PAR-01..05`) y existentes (`WP-RES`, `WP-AUTO`, `WP-PRT`, `WP-CAT`, `WP-BUG`) en verde y ausencia total de directorio `__tests__/`.
  4. **Compuerta 4 (Pruebas Rust `LanStore :4545`):** `cargo test --manifest-path src-tauri/Cargo.toml` con `0` fallos.
  5. **Compuerta 5 (Build Producción Next.js):** `npm run build` en verde.
  6. **Compuerta 6 (Builds Nativos Desktop UI + Comandero APK UI + Rust Check):** `npm run pos:build:ui`, `npm run comandero:build:ui` y `cargo check --manifest-path src-tauri/Cargo.toml` en verde.

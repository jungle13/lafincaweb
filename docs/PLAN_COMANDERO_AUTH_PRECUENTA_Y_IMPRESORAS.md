# AUDITORÍA FORENSE Y PLAN ATÓMICO — ACCESO ADMIN EN COMANDEROS, PRECUENTAS E IMPRESORAS SINCRONIZADAS

**Proyecto:** ELIANA POS / La Finca  
**Arquitectura:** Next.js App Router + Supabase + Tauri 2.0 (`LanStore :4545`) + Android APK  
**Referencia base:** `docs/PROJECT_CONTEXT.md`  
**Objetivo:** Plan ejecutable directamente por **Helium Medium** en **3 Work Packages atómicos (`WP-PRT-01` .. `WP-PRT-03`)**, **0 migraciones SQL** y **0 imports `next/*`** en capas compartidas/desktop/móvil.

---

## 1. DIAGNÓSTICO FORENSE EXACTO (`archivo:línea`)

### Frente 1 — Fallo de Validación de Contraseña Admin en Ajustes desde Comanderos (Online y LAN/Offline)

La validación falla por **4 causas encadenadas** y, aun si pasara, existe un **5.º bloqueo HTTP 401/403** que impediría guardar impresoras desde una Comandera:

1. **Caché local `eliana_offline_users_v1` siempre vacía en Comanderos (`pos-desktop/main.tsx:488-505, 724-758` + `lib/posApiClient.ts:15, 168, 287`):**
   - Una Comandera Desktop o Web LAN (`:4545`) nunca pasa por `/api/auth/login` (monta `<PosAppShell user={null} />`). Por tanto, `localStorage.getItem('eliana_offline_users_v1')` (`OFFLINE_USERS_KEY`) es **`null`** permanentemente.
2. **Validación 100% local sin consulta Online ni respaldo a `LanStore :4545` (`components/pos/PosAppShell.tsx:3983-3992, 4809-4821`):**
   - Ambos puntos de entrada a Ajustes en Comandero (`PosWaiterPinGate` en `PosAppShell.tsx:3986` y menú `Más ⋮ -> Configuración Terminal` en `PosAppShell.tsx:4814`) invocan únicamente `verifySupervisorPinOffline(...)` (`lib/posApiClient.ts:279-322`), jamás llaman al servidor ni a Caja Principal (`:4545`).
3. **Argumento `operarios` omitido cuando hay mesero activo (`components/pos/PosAppShell.tsx:4814`):**
   - En `PosAppShell.tsx:4814` se ejecuta `const ok = await verifySupervisorPinOffline(pin);` **sin pasar el segundo argumento `operarios`**. Como `eliana_offline_users_v1` es `null` y `operariosFallback` llega `undefined`, abrir Ajustes desde dentro de una Comandera con turno de mesero abierto falla el **100% de las veces** sin importar qué se escriba.
4. **Desajuste Contraseña Admin vs `pin_hash` de 4 dígitos y exclusión de `password_sistema` / Super-Admins (`components/pos/PosSupervisorPinModal.tsx:50,58`, `app/api/pos/route.ts:432-435, 475-479`, `app/api/pos/comandero-bridge/route.ts:196-198, 245-246`, `lib/authServer.ts:37-42`):**
   - `PosSupervisorPinModal` pide *"PIN o contraseña de un usuario ADMIN o GESTOR"*.
   - Sin embargo, `GET /api/pos` y `GET /api/pos/comandero-bridge` leen `libro_caja_usuarios` seleccionando solo `pos_pin, password_pin` (**omiten `password_sistema`**) y calculan únicamente `pin_hash = SHA-256("pospin:" + id + ":" + (pos_pin || password_pin))`.
   - En consecuencia:
     - Si el administrador ingresa su **contraseña de acceso** (`password_sistema` en `libro_caja_usuarios` o credencial de `DEFAULT_SERVER_USERS` / `AUTH_USERS_JSON`: `admin`, `eliana`, `arturo`, `jackeline` en `lib/authServer.ts:37-42`), `verifySupervisorPinOffline` (`lib/posApiClient.ts:303-317`) compara contra `pin_hash` y rechaza siempre.
     - Además, `verifySupervisorPinOffline` devuelve un simple `boolean`, colapsando todos los casos en `"PIN de Administrador incorrecto."` sin distinguir: *credencial incorrecta*, *usuario válido pero sin rol `ADMIN`/`GESTOR`* o *sin conexión con Caja Principal / Servidor*.
5. **Bloqueo Post-Auth HTTP 401/403 al intentar gestionar impresoras desde Comandera (`app/api/admin-pos/cajas/route.ts:25-29`, `app/api/admin-pos/dispositivos/route.ts:33-37`, `middleware.ts:244-252`, `pos-desktop/main.tsx:132-171`):**
   - Al vincularse por primera vez, `pos-desktop/main.tsx:135` hace `PUT /api/pos/cajas` **sin `issue_token: true`**, dejando la Comandera PC sin `eliana_dt_*` en `DESKTOP_TOKEN_KEY`.
   - Peor aún: tanto `canAssignPeripheralsReq` (`app/api/admin-pos/cajas/route.ts:28`) como `isAdminOrBoundCajaReq` (`app/api/admin-pos/dispositivos/route.ts:36`) tienen la guarda explícita `if (boundCaja && boundCaja.tipo_terminal !== 'COMANDERO_SALON') return true;`, devolviendo **HTTP 403** a toda Comandera, y `middleware.ts:244` tampoco autoriza `GET /api/admin-pos/cajas` con `eliana_dt_*`.
   - Finalmente, en `PosAppShell.tsx:8006` se pasa `canAccessSupportDiagnostics={canAccessSupportDiagnostics}` (`false` en Comandero porque `user === null`), ocultando diagnósticos tras autenticarse como Admin.

---

### Frente 2 — Impresión de Precuentas y Comandas desde Comanderas (PC Desktop y Android APK)

#### A. Comandera PC Desktop (`PosAppShell.tsx` → `usePosOrderMutations.ts` → `usePosShiftAndHardware.ts` → `posPeripheralManager.ts` → `posHardwareBridge.ts`)
- **Estado en UI:** El botón **Precuenta** sí está habilitado para rol Comandero tanto en vista escritorio `>= lg` (`PosAppShell.tsx:5947-5957`, atajo `ALT+P`) como en vista compacta `< lg` (`PosAppShell.tsx:5265-5275`), y `handleImprimirPrecuenta` (`hooks/pos/usePosOrderMutations.ts:2193-2279`) permite imprimir precuenta incluso en mesas de otro mesero (`line 490`).
- **Selección de impresora (`lib/posPeripheralManager.ts:74-190`):**
  - `COMANDA`: `currentCaja.impresora_comandas_id` → `dispositivos` con `rol_uso === 'COMANDAS_COCINA' | 'AMBOS'` → `principal.impresora_comandas_id` → `cfg.ipImpresora`.
  - `PRECUENTA`: `currentCaja.impresora_recibos_id` → `currentCaja.impresora_comandas_id` → `principal.impresora_recibos_id` → `principal.impresora_comandas_id` → `rol_uso === 'RECIBOS_CAJA' | 'AMBOS'` → `cfg.ipImpresora`.
- **3 Bugs Críticos en el Transporte de Impresión desde Comandera PC:**
  1. **Código muerto (`dead code`) que impide a una Comandera PC imprimir en su propio USB o directo por TCP `:9100` (`lib/posHardwareBridge.ts:961-1020`):**
     - En `sendRawTicketOutput`, las líneas `975-1011` tienen un `if (isComandero) { ... return ...; }` incondicional **antes** de la línea `1013` (`if (isTauriDesktop()) invokeTauri('print_escpos_ticket', ...)`).
     - Resultado: una Comandera Tauri Desktop **jamás alcanza `invokeTauri('print_escpos_ticket')`**. No puede imprimir en una impresora USB conectada físicamente a esa Comandera PC ni abrir socket TCP `:9100` directo a una impresora de red cuando la Caja Principal está ocupada o apagada.
  2. **Secuestro erróneo hacia `cfg.ipCajaPrincipal` cuando `imprimirComandasPorPrincipal !== false` (`lib/posHardwareBridge.ts:962-964`):**
     - `remoteHost` evalúa `options?.targetLanHost || (isComandero && cfg.imprimirComandasPorPrincipal !== false ? cfg.ipCajaPrincipal : '')`.
     - Si la Comandera PC tiene asignada una impresora USB local propia (`chosen.caja_host_usb_id === currentCaja.id`, por lo que `targetLanHost` es `null`), `remoteHost` igual fuerza el envío de `usb:ImpresoraComandera` hacia `:4545` de la Caja Principal, donde ese nombre de spooler **no existe**, fallando la impresión.
  3. **`targetLanHost` nulo en impresoras USB registradas manualmente (`lib/posPeripheralManager.ts:171-183` + `app/api/admin-pos/dispositivos/route.ts:172-190`):**
     - `POST` manual de dispositivos nunca guarda `caja_host_usb_id` ni `host_ip_lan`. Si la impresora USB de Caja Principal se registró manualmente y `cfg.imprimirComandasPorPrincipal` se desactivó (o `cfg.ipCajaPrincipal` quedó vacío mientras `principalCaja.ip_lan` sí existe), `targetLanHost` queda `null` y en Modo Local sin internet cae a `posFetch('/api/pos', ENCOLAR_IMPRESION_COMANDA)` que falla por falta de nube.

#### B. Comandera Android APK (`ComanderoOrderScreen.tsx` → `ComanderoMobileApp.tsx` → `comanderoLanClient.ts` → `:4545` / `comandero-bridge`)
- **Estado en UI:** En `components/comandero/ComanderoOrderScreen.tsx:1410-1424`, el botón `Prefactura` está activo para cualquier orden con ítems y llama a `handlePrintPrecuenta` (`components/comandero/ComanderoMobileApp.tsx:1507-1610`).
- **3 Bugs en Impresión desde Android APK:**
  1. **Campos de ruteo omitidos en `GET /api/pos/comandero-bridge` (`app/api/pos/comandero-bridge/route.ts:208-211`):**
     - El `SELECT` de `pos_dispositivos` trae solo `id, nombre, tipo, rol_uso, conexion, direccion, ancho_papel, activo`, **omitiendo `caja_host_usb_id`, `host_ip_lan`, `caja_asignada_id` y `es_contingencia_cocina`**. Al hidratar por Cloud Bridge, `resolvePrinterForAction` pierde el host real de cada impresora USB y la bandera de contingencia.
  2. **Brecha sin impresión cuando `transportMode !== 'LAN_CONNECTED'` pero `sendComanderoOpSmart` recupera LAN (`ComanderoMobileApp.tsx:1525-1575`):**
     - `lanPrintPromise` solo se dispara si el estado React previo `transportMode === 'LAN_CONNECTED'`. Si la APK estaba en `CLOUD_CONNECTED` o `WAITING_ESTABLISHMENT_WIFI` y al pulsar Precuenta `sendComanderoOpSmart` logra conectar por LAN a `POST :4545/lan/action` (`IMPRIMIR_PRECUENTA`), `src-tauri/src/main.rs:7751-7771` solo marca `estado = "PRECUENTA"` en el JSON **sin imprimir**, y como `res.via === 'LAN'` tampoco pasó por `comandero-bridge` para encolar en `pos_cola_impresion`: **la precuenta se marca impresa pero no sale papel**.
  3. **Inconsistencia de título e impresora destino en `comandero-bridge` (`app/api/pos/comandero-bridge/route.ts:951-998`):**
     - `IMPRIMIR_PRECUENTA` en `comandero-bridge` formatea con título `'PREFACTURA'` (en vez de `'PRECUENTA'`) e inserta en `pos_cola_impresion` con `printer_ip: null` y `estacion: 'CAJA'` sin propagar el `printerTarget` resuelto para esa Comandera.

---

### Frente 3 — Split-Brain en Sincronización Bidireccional de Impresoras (Comandera ↔ Caja Principal ↔ Cloud)

Hoy coexisten **5 fuentes de estado desconectadas**:
1. **Supabase:** `pos_cajas` (`impresora_recibos_id`, `impresora_comandas_id`, `monedero_dispositivo_id`) y `pos_dispositivos` (con caché RAM de 30s en Next.js `lib/posCatalogCache.ts`).
2. **`LanStore :4545` en Caja Principal (`src-tauri/src/main.rs:934-935, 8935`):** campos `cajasCatalogo` y `dispositivos` dentro de `eliana_pos_lan_state.json` / SQLite `kv_snapshot`.
3. **`localStorage['eliana_pos_peripherals_cache_v2']`** (`lib/posPeripheralManager.ts:20`).
4. **`localStorage['eliana_cajas_catalogo_v1']` y `eliana_bound_caja_v1`** (`hooks/pos/usePosShiftAndHardware.ts:44, 419, 430`).
5. **`localStorage['eliana_pos_config_v1']`** (`cfg.ipImpresora`, `cfg.anchoTicketMm`, `cfg.imprimirComandasPorPrincipal`) + `lan_node_config.json` (`default_printer_ip` en Rust).

**Puntos exactos donde se produce el Split-Brain:**
1. **`GET /api/pos?scope=live` devuelve `304 Not Modified` aunque cambien impresoras o asignaciones (`app/api/pos/route.ts:919-935`):**
   - El hash ETag `sigSource` incluye `catalogVersion, mesas, ordenes, sesiones, salidasDiaCaja, impresionesRemotasPendientes, pedidosCrmPendientesCount`, **pero NO incluye `cajasCatalogo` ni `dispositivos`**, y `rpc_pos_snapshot_delta` solo calcula `catalogVersion` sobre `productos_venta` / `pos_producto_grupos`.
   - Efecto: si se cambia una impresora en Admin POS o en Comandera mientras no hay movimientos de órdenes, `GET /api/pos?scope=live` responde `304` indefinidamente y la Caja Principal (y por ende `:4545`) **no se entera del cambio**.
2. **`AdminDispositivosCocinaTab` no empuja cambios a `LanStore :4545` ni funciona en Modo Local (`components/admin-pos/AdminDispositivosCocinaTab.tsx:241-274, 299-364`):**
   - Al asignar impresoras (`PUT /api/admin-pos/cajas`), si no hay internet lanza excepción (`line 358`), hace rollback (`setCajas(prevCajas)`) y **bloquea la asignación offline**.
   - Aun con internet, `eliana-peripherals-updated` (`line 351`) solo envía `{ caja: updatedCaja }` (no `dispositivos`), y `PosAppShell.tsx` **nunca invoca `lanSyncSnapshot`** al recibir ese evento, dejando `:4545` desactualizado para las demás terminales LAN.
3. **`syncPrimaryLocalPrinterConfig` contamina `localStorage.ipImpresora` local (`AdminDispositivosCocinaTab.tsx:128-136, 326-331`):**
   - Si `currentCajaId` es `null` (ej. abriendo `/admin-pos` en navegador), editar la impresora de **cualquier** Comandera sobrescribe `eliana_pos_config_v1.ipImpresora` del equipo actual.

---

### Frente 4 — Origen Exacto de Impresoras Duplicadas y Bugs de Asignación

#### A. 4 Causas Exactas de Impresoras Duplicadas
1. **Explosión de duplicados por `.maybeSingle()` sin manejo de `PGRST116` (`app/api/admin-pos/dispositivos/route.ts:93-98`):**
   - `AUTO_REGISTER_DETECTED` busca `.from('pos_dispositivos').select('*').eq('direccion', direccion).maybeSingle()`.
   - Cuando ya existen 2 filas con la misma `direccion` (creadas por `POST` manual en `route.ts:172-191`, que **no valida unicidad**), PostgREST devuelve `data: null, error: { code: 'PGRST116' }`. Como el código ignora `error`, asume que no existe e **inserta una 3.ª, 4.ª y N-ésima copia en cada arranque de Caja Principal**.
2. **Doble registro de la misma impresora de red (Spooler Windows + Escaneo TCP `:9100`) (`lib/posPeripheralManager.ts:288-311` + `AdminDispositivosCocinaTab.tsx:157-178`):**
   - Si una impresora Ethernet (`192.168.1.200`) también está agregada en Windows en un puerto `IP_192.168.1.200` (`w.is_network_port === true`), la autodetección la registra **dos veces**: como `usb:<NombreWindows>` (`USB_WINDOWS`) y como `192.168.1.200:9100` (`LAN_9100`, bautizada `"Impresora de Red #1"`).
3. **Ausencia de clave canónica normalizada (`host + cola` vs `ip:puerto`):**
   - Diferencias de mayúsculas/prefijos (`usb:EPSON`, `usb:epson`, `win:EPSON`, `192.168.1.200` vs `192.168.1.200:9100`) generan registros distintos.
   - A la inversa, si **dos PCs distintos** tienen una cola Windows llamada igual (`usb:POS-80`), buscar solo por `.eq('direccion', 'usb:POS-80')` sin `caja_host_usb_id` hace que ambas PCs se pisen `caja_host_usb_id` y `host_ip_lan` mutuamente en la misma fila.
4. **IDs sintéticos offline `local-dev-*` sin reconciliación (`lib/posPeripheralManager.ts:345` + `AdminDispositivosCocinaTab.tsx:221, 816`):**
   - En fallo de red se inyectan objetos `local-dev-<timestamp>` en caché local que luego chocan o duplican visualmente los UUIDs reales.

#### B. 4 Bugs Exactos de Asignación
1. **Pérdida de columnas de impresoras al editar una caja (`app/api/admin-pos/cajas/route.ts:215` y `app/api/pos/cajas/route.ts:245`):**
   - El `.select('id, codigo, nombre, tipo_terminal, ip_lan, activa, last_seen_at, bound_device_id, bound_device_label')` del `PUT` general **omite `impresora_recibos_id, impresora_comandas_id, monedero_dispositivo_id`**, borrando las asignaciones en memoria al fusionar la respuesta.
2. **Auto-asignación ciega de `registered[0]` (`app/api/admin-pos/dispositivos/route.ts:139-154` + `lib/posPeripheralManager.ts:288-311`):**
   - `syncAutoDetectedPeripherals` empuja primero `lanAddrs` y después `winDetails`. Si la Caja Principal aún no tenía `impresora_recibos_id`, `registered[0]` asigna automáticamente la impresora LAN de Cocina como impresora de recibos de Caja.
3. **IDs huérfanos tras borrar dispositivos (`AdminDispositivosCocinaTab.tsx:276-297` + `app/api/admin-pos/dispositivos/route.ts:255-289`):**
   - Al eliminar un dispositivo o limpiar duplicados, `pos_cajas.impresora_recibos_id` / `impresora_comandas_id` no se reasignan al registro sobreviviente (o `null`), dejando punteros rotos que disparan fallbacks impredecibles por `rol_uso`.
4. **`rol_uso` oculto e incoherente con la asignación por terminal (`AdminDispositivosCocinaTab.tsx:782`):**
   - Todo dispositivo agregado manualmente nace con `rol_uso = 'RECIBOS_CAJA'` sin selector para editarlo en las tarjetas del Paso 1, causando que el fallback global de `resolvePrinterForAction` ignore impresoras pensadas para comandas o viceversa.

---

### Frente 5 — Evaluación de "Ingresar Manualmente" y Diagnóstico UX

- **Auditoría de la vista actual (`AdminDispositivosCocinaTab.tsx:515-985` y `PosTerminalSettingsModal.tsx:689-761`):**
  - El botón **"Agregar Dispositivo"** abre un modal técnico con 4 tipos de conexión (`USB_WINDOWS`, `LAN_9100`, `TERMINAL_APP`, `HID_USB`), selector de `"Función"` (`rol_uso`) redundante frente a la tabla de asignación por terminal, campo crudo `"Nombre de Impresora en Windows o Puerto"` (que encima **no guarda `caja_host_usb_id`** y rompe el relevo LAN), y además `PosTerminalSettingsModal.tsx:740-748` muestra otro campo duplicado `"Cola USB o IP Respaldo"` en la pestaña Red Local.
- **¿Para qué caso real sirve hoy ingresar manualmente?**
  - **Únicamente para 1 caso real:** registrar una **impresora térmica de red TCP/IP (`:9100`) con IP fija** (ej. en otra subred/VLAN o temporalmente apagada durante el escaneo `/24`).
  - Para impresoras **USB/Windows** es contraproducente (Windows Spooler ya conoce el nombre exacto en esta PC y en Caja Principal `:4545`), para **KDS Cocina** es innecesario (es la ruta `/cocina`) y para **Lectores de Barras HID** es inútil (emulan teclado sin driver POS).

---

## 2. PLAN COMPACTO Y ATÓMICO PARA HELIUM MEDIUM (`WP-PRT-01` .. `WP-PRT-03`)

### Justificación de Cero Migraciones SQL
- **0 migraciones SQL necesarias:** `pos_cajas` ya posee `impresora_recibos_id`, `impresora_comandas_id`, `monedero_dispositivo_id`, `ip_lan`, `tipo_terminal`, `bound_device_token_hash`; `pos_dispositivos` ya posee `id`, `nombre`, `tipo`, `rol_uso`, `conexion`, `direccion`, `ancho_papel`, `caja_host_usb_id`, `host_ip_lan`, `es_contingencia_cocina`, `activo`; y `pos_cola_impresion` ya posee `printer_ip`, `estacion`, `contenido_escpos`, `job_key`. Toda la deduplicación, limpieza segura de duplicados existentes y sincronización bidireccional se resuelve en código TypeScript + Rust (`LanStore :4545`).

---

### `WP-PRT-01` — Auth Admin Robusta en Ajustes de Comanderos (Online + LAN `:4545`) e Impresión Fiable de Precuentas y Comandas (PC + Android)

#### Archivos Exactos a Modificar / Crear
1. `lib/supervisorAuth.ts` *(extender contrato puro sin `next/*`)*
2. `app/api/pos/route.ts` *(hidratar hashes admin seguros + acción `VERIFY_ADMIN_SETTINGS_ACCESS` con token firmado efímero)*
3. `app/api/pos/comandero-bridge/route.ts` *(incluir columnas completas de `pos_dispositivos` y hashes admin; alinear `IMPRIMIR_PRECUENTA`)*
4. `app/api/admin-pos/cajas/route.ts`, `app/api/admin-pos/dispositivos/route.ts` y `middleware.ts` *(aceptar token efímero de sesión Admin `X-Eliana-Admin-Access` emitido tras validar contraseña admin en Comandero)*
5. `src-tauri/src/main.rs` *(endpoint `POST /lan/verify-admin` sobre snapshot cacheado en `:4545` + asegurar que `/lan/print` resuelva colas USB locales de Caja Principal)*
6. `lib/posApiClient.ts` *(función `verifyAdminSettingsAccess` Online → LAN `:4545` → caché local con códigos tipados + adjuntar `X-Eliana-Admin-Access` en `posFetch` mientras el modal de Ajustes esté abierto)*
7. `components/pos/PosSupervisorPinModal.tsx`, `components/pos/PosAppShell.tsx` y `pos-desktop/main.tsx` *(mensajes diferenciados, paso de `operarios`, `issue_token: true` en vinculación inicial y `canAccessSupportDiagnostics` activo durante sesión admin)*
8. `lib/posPeripheralManager.ts`, `lib/posHardwareBridge.ts`, `components/comandero/ComanderoMobileApp.tsx` *(ruteo determinístico de Precuenta y Comanda en PC Comandera y Android APK)*
9. `tests/comanderoAdminAuthAndPrecuenta.test.ts` *(nuevo test unitario en `tests/`)*

#### Especificación Técnica Exacta (`WP-PRT-01`)
1. **Validación Admin Multicapa (Online + LAN `:4545` + Offline) con Mensajes Claros:**
   - **Hashes duales en snapshot (`GET /api/pos` y `GET /api/pos/comandero-bridge`):**
     - En `libro_caja_usuarios`, seleccionar también `password_sistema` y emitir en cada operario:
       - `pin_hash`: `SHA-256("pospin:" + id + ":" + (pos_pin || password_pin))` (si tiene PIN).
       - `pass_hash`: `SHA-256("pospass:" + id + ":" + password_sistema)` (si tiene contraseña).
       - `is_admin_authorizer`: `true` si `rol` es `ADMIN`/`GESTOR` o `permisos.acceso_admin_total === true` o `username` está en `SUPER_ADMIN_USERNAMES` (`admin`, `eliana`, `arturo`, `jackeline`).
     - Incluir además entradas virtuales solo-hash (`id: "srv:<username>"`, `is_admin_authorizer: true`, `pass_hash`) para `DEFAULT_SERVER_USERS` / `AUTH_USERS_JSON` (`lib/authServer.ts`) que no tengan fila duplicada en `libro_caja_usuarios`, de modo que cuando Caja Principal sincroniza su snapshot con `LanStore :4545`, **todas las credenciales autorizadas quedan cacheadas como hash SHA-256 salado (nunca texto plano) en `:4545`**.
   - **Nuevo verificador unificado `verifyAdminSettingsAccess(credential, { username?, operarios, lanHost, lanKey })` en `lib/posApiClient.ts`:**
     - Retorna `{ ok: boolean; code: 'OK' | 'INVALID_CREDENTIALS' | 'INSUFFICIENT_PERMISSIONS' | 'NO_CONNECTION'; authorizerName?: string; adminAccessToken?: string }`.
     - **Orden de resolución:**
       1. **Online (`POST /api/pos` acción `VERIFY_ADMIN_SETTINGS_ACCESS`):** valida contraseña o PIN contra `authenticateCredentials` (`lib/authServer.ts`) + `libro_caja_usuarios` (`password_sistema`, `pos_pin`, `password_pin`). Si la credencial coincide con un usuario `CAJERO`/`MESERO` sin permisos admin, devuelve `403 { code: 'INSUFFICIENT_PERMISSIONS' }`. Si es `ADMIN`/`GESTOR`/`acceso_admin_total`, devuelve `200 { ok: true, code: 'OK', authorizerName, adminAccessToken }` (JWT HS256 con ` AUTH_SECRET`, TTL `30 min`, `scope: 'POS_TERMINAL_ADMIN'`).
       2. **Respaldo LAN (`POST http://<ipCajaPrincipal>:4545/lan/verify-admin`):** si no hay internet, consulta a Caja Principal `:4545`. Rust verifica contra `operarios` del `LanStore` comparando `pin_hash` y `pass_hash`:
          - Si coincide con un operario donde `is_admin_authorizer == true` → `200 { ok: true, code: "OK", authorizerName }`.
          - Si coincide únicamente con un operario sin permisos (`is_admin_authorizer == false`) → `403 { ok: false, code: "INSUFFICIENT_PERMISSIONS" }`.
          - Si hay operarios cargados y no coincide con ninguno → `401 { ok: false, code: "INVALID_CREDENTIALS" }`.
       3. **Respaldo en memoria local (`operarios` de `PosAppShell` / `OFFLINE_USERS_KEY`):** si la propia terminal tiene `operarios` hidratados con hashes, aplica la misma distinción `INSUFFICIENT_PERMISSIONS` vs `INVALID_CREDENTIALS`; si `operarios` está vacío y ni Cloud ni `:4545` responden, devuelve `{ ok: false, code: 'NO_CONNECTION' }`.
   - **UX en `PosSupervisorPinModal.tsx` y `PosAppShell.tsx`:**
     - Permitir ingresar **Contraseña o PIN de Administrador** (opcionalmente usuario o detección directa sobre administradores activos) y mostrar mensajes exactos:
       - `INVALID_CREDENTIALS`: *"Contraseña o PIN incorrecto."*
       - `INSUFFICIENT_PERMISSIONS`: *"Este usuario no tiene permisos de administración (requiere ADMIN o GESTOR)."*
       - `NO_CONNECTION`: *"Sin conexión con Caja Principal ni Servidor para validar permisos."*
     - Pasar siempre `operarios` en `PosAppShell.tsx:3986` y `PosAppShell.tsx:4814`.
     - Guardar `adminAccessToken` en memoria de sesión mientras `showSettingsModal === true` (limpiándolo al cerrar Ajustes) para que `posFetch` envíe `X-Eliana-Admin-Access`, autorizando `GET/POST/PUT/DELETE` en `/api/admin-pos/cajas` y `/api/admin-pos/dispositivos` en `middleware.ts` y rutas API, además de habilitar `canAccessSupportDiagnostics={isSettingsAdminAuthorized || canAccessSupportDiagnostics}`.
     - En `pos-desktop/main.tsx:135`, incluir `issue_token: true` y persistir `device_token` si se emite.

2. **Impresión Extremo a Extremo de Precuentas y Comandas desde Comanderas (PC y Android):**
   - **Fix en `lib/posPeripheralManager.ts` (`resolvePrinterForAction`):**
     - Si el dispositivo elegido (`chosen`) es `USB_WINDOWS` (`isUsbSpoolTarget(chosen.direccion)`):
       - Si `chosen.caja_host_usb_id` coincide con `currentCaja.id` → **destino local** (`targetLanHost = null`, `isLocalToCurrentTerminal = true`).
       - Si `chosen.caja_host_usb_id` apunta a otra caja → `targetLanHost = hostCaja.ip_lan || chosen.host_ip_lan || cfg.ipCajaPrincipal`.
       - Si `chosen.caja_host_usb_id` es `null` (registro legado) y la terminal actual es `COMANDERO` → asumir que el spooler USB vive en Caja Principal (`targetLanHost = principal.ip_lan || cfg.ipCajaPrincipal`), evitando que `targetLanHost` quede vacío.
   - **Fix del Dead Code y Ruteo en `lib/posHardwareBridge.ts` (`sendRawTicketOutput`):**
     - Eliminar el `return` prematuro de `if (isComandero)` cuando la Comandera corre en **Tauri Desktop (`isTauriDesktop()`)** y la impresora es:
       1. **TCP/IP de red (`192.168.x.x:9100`):** en Tauri Desktop, conectar **directo por TCP `:9100`** (`invokeTauri('print_escpos_ticket')`); si falla el socket directo (ej. subred aislada) y existe `cfg.ipCajaPrincipal`, intentar relevo por `POST http://<ipCajaPrincipal>:4545/lan/print` y, solo si ambos fallan y hay internet, encolar en `ENCOLAR_IMPRESION_COMANDA`.
       2. **USB conectada físicamente a la propia Comandera PC (`isLocalToCurrentTerminal`):** imprimir directo en su propio Windows Spooler vía `invokeTauri('print_escpos_ticket')` **sin desviarla a `:4545` de Caja Principal**.
       3. **USB conectada a Caja Principal (`targetLanHost` presente):** enviar relevo HTTP inmediato a `POST http://<targetLanHost>:4545/lan/print` (funciona con o sin internet); solo si `:4545` no responde y hay internet, respaldar con `ENCOLAR_IMPRESION_COMANDA` (pasando `estacion: 'CAJA'` para Precuenta y `printer_ip: printerIp`).
   - **Fix en Android APK (`ComanderoMobileApp.tsx`, `comanderoLanClient.ts`, `comandero-bridge/route.ts`):**
     - En `GET /api/pos/comandero-bridge`, incluir `caja_host_usb_id, host_ip_lan, caja_asignada_id, es_contingencia_cocina` en `pos_dispositivos`.
     - En `handlePrintPrecuenta` (`ComanderoMobileApp.tsx:1507-1610`), intentar **siempre** el envío de impresión LAN `printComandaSmart` cuando `lanConfig.hostIp` esté configurado (no bloquearlo por el valor previo de `transportMode`), con `job_key` idempotente (`precuenta:${orden.id}:${nextPrintSeq}`). Si `sendComanderoOpSmart` se ejecutó vía `LAN`, garantizar que `printComandaSmart` hacia `:4545/lan/print` se ejecute; si se ejecutó vía `CLOUD` y `:4545/lan/print` falló, `comandero-bridge` (`IMPRIMIR_PRECUENTA`) encola en `pos_cola_impresion` usando título `'PRECUENTA'` y el `printer_target` resuelto de esa Comandera.

---

### `WP-PRT-02` — Sincronización Bidireccional (Comandera ↔ Caja Principal `:4545` ↔ Cloud) y Motor de Deduplicación Estricta

#### Archivos Exactos a Modificar / Crear
1. `lib/posPrinterDeduplicator.ts` *(nuevo módulo puro sin `next/*`: clave canónica, normalización, colapso de duplicados Spooler+IP y re-mapeo seguro de asignaciones)*
2. `app/api/admin-pos/dispositivos/route.ts` *(upsert idempotente sin bug `.maybeSingle()`, acción `DEDUPLICATE_AND_CLEAN`, preservación de asignaciones en `pos_cajas`)*
3. `app/api/admin-pos/cajas/route.ts` y `app/api/pos/cajas/route.ts` *(incluir columnas de impresoras en todos los `.select(...)`)*
4. `app/api/pos/route.ts` *(incluir firma de `cajasCatalogo` y `dispositivos` en `sigSource` del ETag `scope=live` para erradicar el `304` obsoleto)*
5. `src-tauri/src/main.rs` *(nuevos endpoints `GET /lan/peripherals` y `POST /lan/peripherals` en `:4545` que actualizan `cajasCatalogo` + `dispositivos` en vivo, despiertan `wait_for_change` y guardan mutaciones pendientes de configuración para reconciliar con Cloud al volver internet)*
6. `lib/posHardwareBridge.ts` y `lib/posPeripheralManager.ts` *(clientes `lanGetPeripherals` / `lanSavePeripherals` + reconciliación automática Caja Principal → Cloud + prohibición de sobrescribir con `localStorage` viejo)*
7. `hooks/pos/usePosShiftAndHardware.ts` *(sincronizar cambios de `cajasCatalogo`/`dispositivos` entre Cloud y `LanStore :4545`, eliminando `local-dev-*` huérfanos)*
8. `tests/posPrinterDeduplicatorAndSync.test.ts` *(nuevo test unitario en `tests/` + tests Rust en `src-tauri/src/main.rs`)*

#### Especificación Técnica Exacta (`WP-PRT-02`)
1. **Clave Canónica Única de Impresora (`lib/posPrinterDeduplicator.ts`):**
   - Función pura `buildCanonicalPrinterKey(dev)`:
     - **Red TCP/IP (`LAN_9100` o dirección `IP[:puerto]`):** `tcp:<ipv4_normalizada>:<puerto_default_9100>` (ej. `192.168.1.200` y `192.168.1.200:9100` → `tcp:192.168.1.200:9100`).
     - **Windows Spooler en puerto de red (`is_network_port === true` con IPv4 extraíble de `port_name`, ej. `IP_192.168.1.200` o `192.168.1.200_1`):** si en el mismo escaneo o catálogo existe la impresora TCP en esa misma IP (`tcp:192.168.1.200:9100`), **fusionar en un único dispositivo** priorizando el registro existente asignado (evitando el doble registro `usb:Nombre` + `192.168.1.200:9100`).
     - **USB / Spooler local (`USB_WINDOWS`):** `usb:<caja_host_usb_id || 'legacy'>:<queue_name_trim_lowercase>` (diferencia correctamente dos impresoras USB llamadas `POS-80` en dos PCs distintas, pero colapsa `usb:EPSON TM-T88V`, `USB:epson tm-t88v` y `win:EPSON TM-T88V` de la misma PC).
   - Etiqueta legible canónica `formatPrinterDisplayLabel(dev, cajas, currentCajaId)`:
     - Ej. `EPSON TM-T88V · En esta PC (USB)`, `EPSON TM-T88V · Vía Caja Principal (USB)` o `Cocina · Red 192.168.1.200:9100`.
2. **Erradicación de Duplicados en Servidor y Limpieza Segura:**
   - En `app/api/admin-pos/dispositivos/route.ts`:
     - Reemplazar `.eq('direccion', direccion).maybeSingle()` por carga completa de `pos_dispositivos` + búsqueda por `buildCanonicalPrinterKey`. Si ya existían múltiples filas con la misma clave canónica:
       1. Elegir como **canónica ganadora** la fila que ya esté referenciada en `pos_cajas` (`impresora_recibos_id` o `impresora_comandas_id`), o la más antigua activa.
       2. Re-apuntar atómicamente cualquier `pos_cajas.impresora_recibos_id` / `impresora_comandas_id` que apunte a un ID duplicado hacia el ID ganador.
       3. Eliminar los IDs duplicados sobrantes.
     - Aplicar exactamente la misma clave canónica en `POST` manual (upsert en lugar de insert ciego).
     - Corregir la auto-asignación inicial (`route.ts:139-154`): **solo** auto-asignar `impresora_recibos_id` si la caja no tiene ninguna asignada **y** la impresora detectada es USB local de esa misma caja (`caja_host_usb_id === caja_id`), nunca una impresora LAN de cocina al azar.
     - Al eliminar un dispositivo (`DELETE`), limpiar en `pos_cajas` cualquier `impresora_recibos_id` / `impresora_comandas_id` que apuntara a ese ID para evitar punteros huérfanos.
   - En `app/api/admin-pos/cajas/route.ts:215` y `app/api/pos/cajas/route.ts:245`, incluir `impresora_recibos_id, impresora_comandas_id, monedero_dispositivo_id` en el `.select(...)`.
3. **Flujo Único de Sincronización Bidireccional (Comandera ↔ `:4545` ↔ Cloud):**
   - **Fix ETag Cloud (`app/api/pos/route.ts:919-935`):** agregar `cajasCatalogo` y `dispositivos` a `sigSource` en `GET /api/pos` para que cualquier cambio hecho en Admin POS, Caja Principal o Comandera invalide de inmediato el `304` y llegue en el siguiente ciclo de polling (`<= 5s`).
   - **Endpoint compartido `GET/POST /lan/peripherals` en `LanStore :4545` (`src-tauri/src/main.rs`):**
     - `POST /lan/peripherals` recibe `{ op: 'ASSIGN_CAJA' | 'UPSERT_DEVICE' | 'DELETE_DEVICE' | 'SYNC_CATALOG', caja?, dispositivo?, dispositivo_id?, cajasCatalogo?, dispositivos?, updated_at_ms, dirty_for_cloud: boolean }`:
       - Actualiza inmediatamente `root["cajasCatalogo"]` y `root["dispositivos"]` (deduplicados) en SQLite/`eliana_pos_lan_state.json`.
       - Incrementa `state_version` y notifica `Condvar` (`wait_for_change`), por lo que **Caja Principal y todas las Comanderas conectadas a `:4545` reciben el cambio en tiempo real (< 1s)**.
       - Si `dirty_for_cloud == true` (cambio hecho sin internet desde Comandera o Caja Principal), persiste el parche en `root["pendingPeripheralSync"]` para que Caja Principal lo suba automáticamente a `/api/admin-pos/dispositivos` y `/api/admin-pos/cajas` apenas regrese internet (y proteja `write_state` en Rust para no pisar `cajasCatalogo`/`dispositivos` locales sucios con un snapshot Cloud viejo mientras `pendingPeripheralSync` no se haya confirmado).
   - **Escritura dual desde cualquier terminal (Caja Principal o Comandera autenticada como Admin):**
     1. Si hay internet: persiste en `/api/admin-pos/cajas` o `/api/admin-pos/dispositivos` **y acto seguido** empuja el resultado consolidado a `POST http://<ipCajaPrincipal>:4545/lan/peripherals` (`dirty_for_cloud: false`).
     2. Si está en Modo Local (sin internet): persiste directamente en `POST http://<ipCajaPrincipal>:4545/lan/peripherals` (`dirty_for_cloud: true`), con UUID determinístico v4 (cero IDs `local-dev-*`), funcionando 100% offline.
   - **Eliminación de sobrescritura por `localStorage`:** `syncPrimaryLocalPrinterConfig` solo actualiza `eliana_pos_config_v1.ipImpresora` cuando `currentCajaId != null && caja.id === currentCajaId`, jamás al editar otra terminal.

---

### `WP-PRT-03` — Rediseño UX Limpio de Gestión de Impresoras, Suite Completa de Verificación y `PROJECT_CONTEXT.md`

#### Archivos Exactos a Modificar / Crear
1. `components/admin-pos/AdminDispositivosCocinaTab.tsx` *(rediseño UX guiado, detección 1-clic multi-origen, selectores directos Comandas/Precuentas con prueba en vivo, sección IP avanzada colapsada)*
2. `components/pos/PosTerminalSettingsModal.tsx` *(eliminar campo confuso duplicado `"Cola USB o IP Respaldo"` en tab Red Local reemplazándolo por resumen de sólo lectura con enlace directo a la pestaña Impresoras; preservar scroll controlado `flex-1 min-h-0 overflow-y-auto`)*
3. `src-tauri/src/main.rs` *(incluir `windowsPrinters` + `hostCajaId` en `GET /lan/peripherals` para que una Comandera PC descubra en 1 clic las impresoras USB instaladas en Caja Principal `:4545`)*
4. `tests/printerSettingsUxModel.test.ts` *(tests de modelo/helpers de detección combinada, validación IP `:9100` y etiquetas de origen)*
5. `docs/PROJECT_CONTEXT.md` *(actualizar mapa vivo manteniéndolo `< 350` líneas)*

#### Especificación Técnica Exacta (`WP-PRT-03`)
1. **Rediseño UX en `AdminDispositivosCocinaTab.tsx` (Simple, Auto-explicativo, Cero Jerga Técnica):**
   - **Cabecera con botón único 1-clic `"Detectar impresoras"`:**
     - Escanea en paralelo: (a) impresoras Windows instaladas en este PC (si es Tauri), (b) impresoras Windows + catálogo compartidos por la Caja Principal vía `GET http://<ipCajaPrincipal>:4545/lan/peripherals`, y (c) impresoras térmicas en red `:9100`, ejecutando automáticamente la deduplicación canónica (`WP-PRT-02`) para que cada impresora física aparezca **una sola vez**.
   - **Bloque Principal Destacado — *"Impresoras de este terminal"* (o selector limpio de terminal al estar en Admin POS / Caja Principal):**
     - **Selector 1: `Impresora de Comandas (Cocina / Barra)`** + botón **`Probar comanda`** al lado (imprime tirilla corta de prueba de comanda por la ruta real: local, `:9100` o relevo `:4545`).
     - **Selector 2: `Impresora de Precuentas y Recibos`** + botón **`Probar precuenta`** al lado (imprime tirilla corta de prueba de precuenta por la ruta real).
     - **Badges visuales claros de origen y estado** junto a cada impresora: `En esta PC (USB)`, `Vía Caja Principal (:4545)`, `Red IP (192.168.x.x)`.
     - Si la terminal es Comandera y la impresora elegida es `Vía Caja Principal`, mostrar nota tranquilizadora automática: *"Se imprimirá al instante a través de la Caja Principal, incluso sin internet."*
     - En terminales `CAJA_PRINCIPAL` / `CAJA_SECUNDARIA`, mantener opción discreta de **Cajón Monedero RJ11** vinculada a la impresora de recibos.
   - **Reemplazo del modal confuso `"Agregar Dispositivo"` por acordeón colapsado `"Agregar impresora de red por IP (Avanzado)"`:**
     - Colapsado por defecto; elimina `USB_WINDOWS` manual, `TERMINAL_APP`, `HID_USB` y el campo críptico `rol_uso`.
     - Solo 4 campos claros con ejemplo: **Nombre** (ej. `Barra` o `Cocina Caliente`), **IP de la impresora** (ej. `192.168.1.200`, validación IPv4 privada), **Puerto** (`9100` prellenado) y **Ancho de papel** (`80 mm` / `58 mm`).
     - Botón **`Probar conexión`** antes de **`Guardar impresora`** (verifica TCP `:9100` directo o vía Caja Principal `:4545` y muestra confirmación clara en verde o causa exacta del fallo).
   - **Botón de mantenimiento seguro `"Limpiar duplicados"`** (además de ejecutarse automáticamente al detectar), que consolida filas repetidas heredadas sin perder ninguna asignación activa.

2. **Protocolo Obligatorio de Cierre y Verificación (`WP-PRT-03`):**
   - **Invariante `0` imports `next/*`:** verificar con búsqueda sobre `lib/`, `hooks/pos/`, `components/pos/`, `components/comandero/` y `components/admin-pos/AdminDispositivosCocinaTab.tsx`.
   - **TypeScript + Tests en `tests/` + Rust:**
     - `npm run typecheck` (`tsc --noEmit`) → `0` errores.
     - `npx vitest run tests/comanderoAdminAuthAndPrecuenta.test.ts tests/posPrinterDeduplicatorAndSync.test.ts tests/printerSettingsUxModel.test.ts` (más suites POS existentes) → `100%` verde.
     - `cargo test --manifest-path src-tauri/Cargo.toml` → `100%` verde.
   - **3 Builds limpios:**
     - Next.js Web/API (`npm run build`).
     - Desktop Tauri Frontend (`npx vite build --config vite.pos.config.ts`).
     - Comandero Android Frontend (`npx vite build --config vite.comandero.config.ts`).
   - **Documentación viva:** actualizar `docs/PROJECT_CONTEXT.md` reflejando autenticación Admin en Comanderos, endpoint `/lan/peripherals` + `/lan/verify-admin` en `:4545` y motor de deduplicación de impresoras, verificando que quede estrictamente en **`< 350` líneas**.

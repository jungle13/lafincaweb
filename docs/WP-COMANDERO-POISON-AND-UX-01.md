# Plan de Acción Quirúrgico: `WP-COMANDERO-POISON-AND-UX-01`

> **Objetivo:** Resolver en un único plan atómico (optimizado por etapas cortas de 1–2 archivos para **Helium Medium**) los 3 bloqueos críticos de operación/sincronización en Desktop + Comandero y las 2 mejoras de UX (toast de impresora auto-ocultable y limpieza de cabecera en `INGRESO POR PIN`).
> **Restricciones innegociables:**
> - **100% finales de línea `LF` (`\n`)** en todos los archivos creados o editados (`git diff --check` limpio).
> - **0 migraciones SQL** · **0 imports `next/*`** en `lib/`, `components/`, `hooks/` o `pos-desktop/`.
> - **Preservar intacto `WP-CLOUD-OPT-01..02`** (cadencias `30 s` activo / `180 s` idle, ahorro ETag/`304` y `0` timers extra cuando la terminal está `En línea` con colas vacías).
> - **Compilación final:** Ejecutar `npm run pos:build` **una sola vez al final** tras pasar todas las compuertas (**NO** ejecutar `comandero:build:apk` ni `git push` hasta validación del usuario).
> - **Regla de salida por etapa para Helium Medium:** Al cerrar cada etapa, responder en el chat en **máximo 5 líneas** (archivos modificados, validación corrida y estado).

---

## Diagnóstico Técnico Consolidado (Auditoría Solo Lectura)

### 1. Identificador Tauri y Ruta Real de Caché WebView2 en Windows
- **`src-tauri/tauri.conf.json` (L5):** `"identifier": "com.eliana.pos"` (`productName: "ELIANA POS"`, `version: "2.4.0"`).
- **Ruta real de caché y almacenamiento WebView2 (`localStorage`, Cache Storage, IndexedDB) en Windows:**
  - `%LOCALAPPDATA%\com.eliana.pos\EBWebView` (`C:\Users\<USUARIO>\AppData\Local\com.eliana.pos\EBWebView`).
  - Datos locales nativos Tauri / SQLite (`eliana_pos_local.db`, `lan_node_config.json`): `%APPDATA%\com.eliana.pos` y `%LOCALAPPDATA%\com.eliana.pos`.

### 2. Causa Raíz — Bug 1: Comandero congelado en `"Verificando estado del turno..."` (`pos_cmd`, `effectiveLanHost: ""`)
- **Ubicación exacta:** `components/pos/PosAppShell.tsx` L5155–L5165 (`if (loading) { ... Verificando estado del turno... }`), evaluado **antes** de `PosWaiterPinGate` (L5179 `if (isComanderoMode && !activeWaiter)`).
- **Mecanismo del bloqueo:**
  1. `hooks/pos/usePosShiftAndHardware.ts` (L257) inicializa `posConfig` con `useState(DEFAULT_ELIANA_POS_CONFIG)` (`rolTerminal: 'PRINCIPAL'`, `ipCajaPrincipal: '127.0.0.1:4545'`) en vez de hidratar síncronamente `loadElianaPosConfig()` + `restoreBoundCajaFromStorage()`. En el Render 1 de un Comandero (`boundCaja.tipo_terminal === 'COMANDERO_SALON'` o ruta `/comandero`), `isComanderoMode` ya es `true` pero `posConfig.rolTerminal` sigue siendo `'PRINCIPAL'`, por lo que `effectiveLanHost` vale `'127.0.0.1:4545'` y `usesPrimaryLanBusFirst` vale `true`, disparando en `PosAppShell.tsx` (L1576) la rama LAN inicial que se cancela/compite en el Render 2 cuando `posConfig` pasa a `rolTerminal: 'COMANDERO'` y `effectiveLanHost: ""`.
  2. Un Comandero **no verifica turno de caja (`sesionActiva`)**; sin embargo, `if (loading)` bloquea el paso a `<PosWaiterPinGate />` (`"Ingreso por PIN"`). Además, si `GET /api/pos` falla y entra al `catch` de `fetchPosState` (L1494–L1505) con `effectiveLanHost === ""`, `lanGetState("", ...)` normaliza `""` a `127.0.0.1:4545` (`2.5 s`) y `discoverPrimaryServerOnSubnet` escanea 254 IPs (`~8.1 s`) antes del `finally { setLoading(false) }`.

### 3. Causa Raíz — Bug 2: Cola zombi `403` + `mustBlockCloud` dejando `MESAS (0)` y catálogo vacío
- En `fetchPosState` (`PosAppShell.tsx` L1350–L1379), cuando `offlineQueueRef.current.length > 0`, `shouldBlockCloudPayloadForPendingOutbox` devuelve `mustBlockCloud === true` (incluso en `COMANDERO` y `SECUNDARIA` con `shouldReadLocalLan === false`) y hace `return` **descartando todo el payload `200 OK` de la nube** (`productos`, menú del día, `categorias`, `zonas`, `operarios` y `mesas`).
- En `syncBidirectionalWithCloud` Paso 1B (`DRAINING_LOCAL`, `PosAppShell.tsx` L2677–L2718), cualquier respuesta `!res.ok` reencola la operación en `remainingLocal.push(op)` indefinidamente, incluso ante rechazos definitivos `4xx` de regla de negocio como `403 "Solo se pueden editar opciones de grupo en ítems PENDIENTE."`, perpetuando `offlineQueue.length > 0` y `mustBlockCloud === true` para siempre. Además, `PosSyncInspectorDrawer.tsx` (L148) hace `if (!effectiveLanHost) return;`, ignorando cuarentenas locales cuando `effectiveLanHost === ""`.

### 4. Causa Raíz — Bug 5: `.exe` Caja Principal congelado 8+ min en `isOnline: false`, `lanConnected: true`, `phase: "WAITING_BACKOFF"`, `circuit: CLOSED (failureCount: 0)`, `lastHealthCheck: null`
- **(c) Por qué `GET /api/pos` lanzó `"Failed to fetch"` en WebView2 Desktop (`lib/posApiClient.ts` L1536–L1565):**
  En el shell standalone Tauri (`http://tauri.localhost` → cross-origin `https://eliana-pos.vercel.app`), `posFetch` enviaba `credentials: 'include'` + `cache: 'no-store'` + `If-None-Match`. Ante cualquier reset HTTP/2, corte frío de edge sin cabeceras CORS o rechazo de credenciales cross-origin en WebView2, `fetch()` lanza `TypeError: Failed to fetch`; cuando esa falla tarda `>= 1500 ms` (habitual en DNS/TLS/Wi-Fi), la guarda `elapsedMs < 1500` (L1559) **impide el fallback a `invokeDesktopHttpProxy` (Rust `reqwest`)**. Además, si `invokeDesktopHttpProxy` sí corre con `If-None-Match`, `desktop_http_proxy` en Rust no devuelve el header `ETag`.
- **(b) Transición silenciosa del circuito (`lib/posApiClient.ts` L1045–L1052):**
  `getPosCloudCircuitState(nowMs)` transiciona `OPEN` → `HALF_OPEN` únicamente al leerse por tiempo **sin emitir ningún evento**. Cuando más tarde una petición auxiliar (ej. `/api/pos/version`, que coincide con `pathOrUrl.includes('/api/pos')` en `closeCircuitIfValidCloudJson`) o lectura posterior deja el circuito en `CLOSED (failureCount: 0)`, el `reconnectTimer` sigue dormido en el backoff viejo.
- **(a) Por qué `reconnectTimer` no ejecutó `/api/health` (`lastHealthCheck: null`) y `fetchPosState` se detuvo (`PosAppShell.tsx` L1737, L2220–L2240, L2800–L2816):**
  1. Cuando `reconnectTimer` disparó durante la ventana `OPEN`, `syncBidirectionalWithCloud` retornó en L2223 fijando `phase = 'WAITING_BACKOFF'` **antes** de `/api/health` (`lastHealthCheck: null`), y `scheduleReconnectCheck` programó `computeCloudRetryBackoffMs` (hasta `300_000 ms` = **5 min** adicionales encima del cooldown).
  2. Si `lastCloudOkAtRef` se actualizó `< 15 s` antes, `recentlyHealthy` (L2238) salta `/api/health` aunque `!isOnlineRef.current` o `phase === 'WAITING_BACKOFF'`.
  3. El `useEffect` del polling `setInterval` (L1737–L1738) incluye `isOnline` y `lanConnected` en sus dependencias (pese a que `resolvePosCloudPollIntervalMs` ni siquiera usa `isOnline`), reiniciando desde cero el intervalo (`180 s` cuando `documentHidden` o sin turno) en cada cambio de estado.

---

## Resumen de Archivos del Plan

| Etapa | Acción | Archivo | Propósito |
| :---: | :--- | :--- | :--- |
| **1** | `[MODIFICAR]` | `lib/posApiClient.ts` | Fix Bug 5(b)(c): `credentials: 'omit'` en standalone Tauri, fallback `invokeDesktopHttpProxy` sin tope `1500 ms` (limpiando `If-None-Match`), timer exacto `OPEN -> HALF_OPEN` con evento `POS_CLOUD_CIRCUIT_READY_EVENT` y tope de cooldown de polling (`60 s`). |
| **2** | `[MODIFICAR]` | `lib/posOutboxSyncEngine.ts` | Fix Bug 2 (motor puro): clasificador `isDefinitiveBusinessRule4xxStatus` (`400/403/404/409/422`, excluyendo `401/402/408/429`) + helpers puros de `localQuarantinedOps` en `localStorage` (`eliana_pos_quarantined_ops_v1`). |
| **2** | `[MODIFICAR]` | `lib/posOptimisticEngine.ts` | Fix Bug 2 (motor puro): `buildSafeCloudCatalogAndTablesPayload` para hidratar `productos`, menú del día, catálogos y `mesas` cuando `mustBlockCloud === true` sin sobrescribir `ordenes` activas. |
| **3** | `[MODIFICAR]` | `hooks/pos/usePosShiftAndHardware.ts` | Fix Bug 1 + soporte UX 3: inicialización síncrona lazy de `posConfig` en Render 1 (sin falso `PRINCIPAL` / `127.0.0.1:4545` en Comandero) y respeto al flag de silencio de alertas de impresora en `safePrintTicket`. |
| **4** | `[NUEVO]` | `components/pos/PosPrintErrorToast.tsx` | UX 3: toast flotante compacto (`fixed bottom-4 right-4 z-50 max-w-md`, auto-hide `6000 ms`, pausa en hover, `Reintentar (N)`, `Descartar`, `×`), `<PosPrintPendingBadge />` y helpers `localStorage` del switch de silencio. |
| **5** | `[MODIFICAR]` | `components/pos/PosAppShell.tsx` | Integración Bugs 1, 2, 5(a) y UX 3 (retiro de banner rojo fijo, montaje de toast + badge junto a `En línea` + switch en menú `⋮`). |
| **5** | `[MODIFICAR]` | `components/pos/PosSyncInspectorDrawer.tsx` | Soporte de visualización, reintento y descarte de `localQuarantinedOps` incluso cuando `effectiveLanHost === ""`. |
| **6** | `[MODIFICAR]` | `components/pos/PosWaiterPinGate.tsx` | UX 4: retirar badge `Comandero de Salón · Pedidos` y estado `· En línea (Nube)` / variantes, dejando limpio `Terminal: <nombre>` bajo `ELIANA POS`. |
| **6** | `[MODIFICAR]` | `tests/comanderoMovementsAndWaiterSwitch.test.ts` | Alinear contrato estático de `PosWaiterPinGate.tsx` tras retirar `Comandero de Salón · Pedidos`. |
| **7** | `[NUEVO]` | `tests/posComanderoPoisonSyncAndUx.test.ts` | Suite Vitest focalizada cubriendo Bugs 1, 2, 5 y UX 3, 4 + ejecución de compuertas y `npm run pos:build` único final. |

---

## Etapa 1 — Blindaje WebView2 `posFetch` y Despertador Exacto de Circuit Breaker (`Bug 5b + 5c`)

- **Archivo a modificar (1):** `lib/posApiClient.ts`
- **Cambios quirúrgicos:**
  1. Exportar `POS_CLOUD_CIRCUIT_READY_EVENT = 'eliana-pos-cloud-circuit-ready'`.
  2. En el circuit breaker (`recordPosCloudFailure`, `recordPosCloudSuccess`, `resetPosCloudCircuit`, `getPosCloudCircuitState`):
     - Acotar el cooldown máximo automático cuando `kind === 'polling'` a `60_000 ms` (evitando bloqueos de `300_000 ms` por microcortes Wi-Fi).
     - Mantener un `circuitHalfOpenTimer: ReturnType<typeof setTimeout> | null`: al entrar en `OPEN`, programar un `setTimeout` exacto por `cooldownMs + 50` que, si sigue `OPEN` y `!isNavigatorExplicitlyOffline()`, cambie `status = 'HALF_OPEN'` y dispare `window.dispatchEvent(new CustomEvent(POS_CLOUD_CIRCUIT_READY_EVENT))`.
     - Si `getPosCloudCircuitState(nowMs)` detecta por reloj que `nowMs - openedAtMs >= cooldownMs` y pasa `OPEN -> HALF_OPEN`, limpiar `circuitHalfOpenTimer` y emitir `POS_CLOUD_CIRCUIT_READY_EVENT` vía `setTimeout(..., 0)` (nunca síncrono dentro de un render).
     - En `closeCircuitIfValidCloudJson(pathOrUrl, res)`, acotar la coincidencia a endpoints reales de estado/salud (`/api/health`, `/api/pos` exacto o con `?`, `/api/pos/kajas` → `/api/pos/cajas`, `/api/pos/kds`), excluyendo `/api/pos/version` para que el chequeo de updates no cierre silenciosamente el circuito sin reconciliar el POS.
  3. En `posFetch`:
     - En `isStandaloneTauriPosShell()` (origen `tauri.localhost` cross-origin contra Vercel, autenticado siempre por headers `Authorization: Bearer` y `X-Eliana-Device-Id`), usar por defecto `credentials: rest.credentials ?? (isSameOrigin ? 'same-origin' : isStandaloneTauriPosShell() ? 'omit' : 'include')`.
     - Eliminar el tope rígido `elapsedMs < 1500` para el fallback nativo `invokeDesktopHttpProxy`: permitir el fallback siempre que `!isAbortOrTimeout && !rest.signal?.aborted && isTauriDesktop() && isStandaloneTauriPosShell() && fullUrl.startsWith('http')`, calculando `proxyTimeoutMs = Math.max(2500, Math.min(5000, effectiveTimeoutMs - elapsedMs + 1500))`.
     - Antes de invocar `invokeDesktopHttpProxy`, clonar `mergedHeaders` eliminando `If-None-Match` para que `reqwest` reciba siempre un `200 OK` JSON completo (dado que `desktop_http_proxy` no propaga el header `ETag`).
- **Validación de etapa:** `npx tsc --noEmit`
- **Instrucción para Helium Medium:** *Al terminar esta etapa, responde en máximo 5 líneas indicando el archivo modificado y el resultado de `npx tsc --noEmit`.*

---

## Etapa 2 — Motores Puros: Cuarentena `4xx` Local e Hidratación Segura con `mustBlockCloud` (`Bug 2`)

- **Archivos a modificar (2):**
  1. `lib/posOutboxSyncEngine.ts`
  2. `lib/posOptimisticEngine.ts`
- **Cambios quirúrgicos:**
  1. En `lib/posOutboxSyncEngine.ts` (0 imports React/`next/*`):
     - Exportar `DEFINITIVE_BUSINESS_4XX_STATUSES = new Set([400, 403, 404, 409, 422])` y `isDefinitiveBusinessRule4xxStatus(httpStatus?: number | null): boolean` (retorna `true` únicamente para `400, 403, 404, 409, 422`; retorna `false` explícitamente para `401, 402, 408, 429`, `5xx`, `0` o `null`).
     - Exportar `LOCAL_QUARANTINED_OPS_STORAGE_KEY = 'eliana_pos_quarantined_ops_v1'` y tipo `LocalQuarantinedOutboxOp` compatible con `LanQuarantinedOp` (`op_id`, `action`, `payload`, `reason`, `http_status`, `quarantined_at`, `retries`).
     - Exportar helpers puros/seguros con `Storage` inyectable (default `window.localStorage` si existe): `loadLocalQuarantinedOps`, `appendLocalQuarantinedOps` (deduplicado por `op_id`), `removeLocalQuarantinedOp` y `takeLocalQuarantinedOpForRetry`.
  2. En `lib/posOptimisticEngine.ts` (0 imports React/`next/*`):
     - Mantener intacta la firma y comportamiento de `shouldBlockCloudPayloadForPendingOutbox`.
     - Exportar `buildSafeCloudCatalogAndTablesPayload(params: { cloudData: Record<string, unknown>; currentOrders: PosOrden[]; preserveLocalCashSession: boolean }): Record<string, unknown>`:
       - Conserva del `cloudData` todos los catálogos (`productos` incluyendo `es_compuesto`/`es_grupo_menu_dia`/`paso_menu_dia`/`grupos`, `categorias`, `zonas`, `operarios`, `clientes`, `cajasCatalogo`, `dispositivos`, `insumos`, `subcategoriasPos`, `categoriasContables`, `conceptosGastoRecientes`, `categoriasGastoRecientes`, `catalogVersion`, `empresaConfig`).
       - Conserva y reconcilia `mesas` proyectando como ocupadas aquellas mesas que tengan una orden local activa (`ABIERTA` / `PRECUENTA`) en `currentOrders`, de modo que `mesas` jamás quede en `MESAS (0)` ni pise una mesa recién abierta offline.
       - Fuerza `ordenes: undefined` (para que `applyPosPayload` **jamás** sobrescriba las `ordenes` activas locales mientras `mustBlockCloud === true`).
       - Si `preserveLocalCashSession === true` (Caja Principal con ops LAN pendientes), omite también los campos de sesión/arqueo para no pisar el turno local antes de aplicar `lanPendingView`.
- **Validación de etapa:** `npx tsc --noEmit`
- **Instrucción para Helium Medium:** *Al terminar esta etapa, responde en máximo 5 líneas indicando los 2 archivos modificados y el resultado de `npx tsc --noEmit`.*

---

## Etapa 3 — Hidratación Síncrona de Rol/Host en Render 1 y Preferencia de Silencio de Impresora (`Bug 1 + UX 3`)

- **Archivo a modificar (1):** `hooks/pos/usePosShiftAndHardware.ts`
- **Cambios quirúrgicos:**
  1. Exportar constante `POS_MUTE_PRINTER_ALERTS_KEY = 'eliana_pos_mute_printer_alerts_v1'` y helper `readMutePrinterAlertsPreference(storage?: Pick<Storage, 'getItem'> | null): boolean`.
  2. Exportar función pura `resolveInitialHydratedPosConfig(): ElianaPosConfig` y usarla en el inicializador lazy `useState<ElianaPosConfig>(() => resolveInitialHydratedPosConfig())` (en lugar de `DEFAULT_ELIANA_POS_CONFIG`):
     - Lee `loadElianaPosConfig()` en cliente.
     - Si `isLanHostedWeb` (`window.location.port === '4545'` fuera de Tauri), fija `rolTerminal: 'COMANDERO'` e `ipCajaPrincipal: window.location.host`.
     - Si la ruta es `/comandero`, asegura `rolTerminal: 'COMANDERO'`.
     - Si existe `boundStored = restoreBoundCajaFromStorage()`, reconcilia `rolTerminal`, `ipCajaPrincipal` y `nombreCaja` con `resolveDesktopCajaRoleAndLanHost` + `CAJAS_CATALOGO_CACHE_KEY` desde el **Render 1**, garantizando que un Comandero con `ipCajaPrincipal` loopback/vacía tenga `rolTerminal === 'COMANDERO'` y `effectiveLanHost === ""` desde el primer render (cero flash falso `PRINCIPAL` / `127.0.0.1:4545`).
  3. En `safePrintTicket`: seguir registrando el ítem en `failedPrints` ante fallo de impresión para no perder la cola reintentable, pero si `readMutePrinterAlertsPreference()` es `true`, omitir `notify('err', ...)` para no interrumpir terminales sin impresora física.
- **Validación de etapa:** `npx tsc --noEmit`
- **Instrucción para Helium Medium:** *Al terminar esta etapa, responde en máximo 5 líneas indicando el archivo modificado y el resultado de `npx tsc --noEmit`.*

---

## Etapa 4 — Componente Nuevo: Toast Auto-Ocultable y Badge Discreto de Impresora (`UX 3`)

- **Archivo a crear (1):** `components/pos/PosPrintErrorToast.tsx` `[NUEVO]`
- **Especificación exacta (0 imports `next/*`, soporte `LIGHT`/`DARK`):**
  1. Constante `POS_PRINT_TOAST_AUTO_HIDE_MS = 6000` y re-export/uso de `POS_MUTE_PRINTER_ALERTS_KEY` + helper `writeMutePrinterAlertsPreference(muted: boolean)`.
  2. Componente `<PosPrintErrorToast />`:
     - Props: `failedPrints: FailedPrintItem[]`, `visible: boolean`, `muted: boolean`, `retrying?: boolean`, `themeMode?: 'LIGHT' | 'DARK'`, `onRetryAll: () => void | Promise<void>`, `onDiscardAll: () => void`, `onHide: () => void`.
     - Si `muted || !visible || failedPrints.length === 0`, retorna `null`.
     - Contenedor flotante compacto que **no empuja el layout**: `fixed bottom-4 right-4 z-50 max-w-md w-[calc(100vw-2rem)] shadow-lg border` (editorial sobrio con acento rojo/ámbar legible en `LIGHT` y `DARK`).
     - Temporizador de auto-ocultado a los **`6000 ms`** (`onHide()`), que **se pausa en `onMouseEnter`** (y `onFocusCapture`) y **se reanuda en `onMouseLeave`**.
     - Muestra resumen compacto (`Error de impresora · {N} pendiente(s)` + `failedPrints[0].error` truncado a 2 líneas) y 3 controles claros:
       - `Reintentar ({failedPrints.length})`
       - `Descartar`
       - Botón `×` (`aria-label="Ocultar alerta de impresora"`, llama `onHide()` conservando los pendientes para el badge).
  3. Componente `<PosPrintPendingBadge />`:
     - Props: `pendingCount: number`, `toastVisible: boolean`, `onReopenToast: () => void`.
     - Se renderiza **únicamente** cuando `pendingCount > 0 && !toastVisible`.
     - Botón compacto (`h-8 px-2`, icono `Printer` + contador `{pendingCount}`) para colocar en el `<header>` junto al indicador `En línea`, que al hacer 1 clic reabre el toast (incluso si estaba silenciado, permitiendo inspección manual bajo demanda).
- **Validación de etapa:** `npx tsc --noEmit`
- **Instrucción para Helium Medium:** *Al terminar esta etapa, responde en máximo 5 líneas indicando el componente creado y el resultado de `npx tsc --noEmit`.*

---

## Etapa 5 — Integración Quirúrgica en `PosAppShell.tsx` y `PosSyncInspectorDrawer.tsx` (`Bugs 1, 2, 5a + UX 3`)

- **Archivos a modificar (2):**
  1. `components/pos/PosAppShell.tsx`
  2. `components/pos/PosSyncInspectorDrawer.tsx`
- **Cambios quirúrgicos en `components/pos/PosAppShell.tsx`:**
  1. **Fix Bug 1 (Desbloqueo definitivo de Comandero → `"INGRESO POR PIN"`):**
     - Al montar en cliente, si `productos.length === 0 && mesas.length === 0`, pre-hidratar de forma segura `eliana_pos_snapshot_v1` (catálogos, `operarios` y `mesas`, respetando `shouldPreserveLocalOrdersOverStaleSnapshot`) para disponibilidad `0 ms`.
     - En el `useEffect` de carga inicial (`L1576–L1612`): solo sellar `initialFetchCajaRef.current = cajaNombre` al despachar `fetchPosState('full', { force: true })` o tras hidratar `lanInitial` válido; añadir un watchdog de arranque (`4000 ms`) mientras `loading === true` que garantice `setLoading(false)` pase lo que pase.
     - En el `catch` de `fetchPosState` (`L1494–L1515`): solo llamar `lanGetState(cur.effectiveLanHost, ...)` cuando `Boolean(cur.effectiveLanHost)` (nunca contra `""` que caía en `127.0.0.1:4545`), y ejecutar `discoverPrimaryServerOnSubnet` en background **sin bloquear** el `finally { setLoading(false) }`.
     - En las compuertas de render (`L5155–L5182`): mover `if (isComanderoMode && standbyMode && !activeWaiter)` e `if (isComanderoMode && !activeWaiter)` **antes** de `if (loading)` (`"Verificando estado del turno..."`), pues el Comandero no verifica turno de caja y debe mostrar `"INGRESO POR PIN"` de inmediato tras el splash mientras `fetchPosState('full')` termina en segundo plano.
  2. **Fix Bug 2 (`mustBlockCloud` + drenado `4xx` en `localOfflineQueue`):**
     - En `fetchPosState` rama `200 OK` con `mustBlockCloud === true` (`L1356–L1379`): aplicar siempre `applyPosPayload(buildSafeCloudCatalogAndTablesPayload({ cloudData: data, currentOrders: latestOrdenesRef.current, preserveLocalCashSession: shouldReadLocalLan }), fetchStartedAtMs, { scope, fetchSeq: myFetchSeq, requestEpoch: fetchStartedEpoch, source: 'CLOUD_POLL' })` antes del overlay opcional `lanPendingView`, actualizando `syncDiagnosticsRef.current.lastSuccessAtIso`. Si `productosCountRef.current === 0 && scope === 'live'` y no hay `full` en vuelo, disparar un `fetchPosState('full', { force: true })` único para hidratar catálogo y menú del día.
     - En `syncBidirectionalWithCloud` Paso 1B (`DRAINING_LOCAL`, `L2677–L2718`): cuando `!res.ok` y `isDefinitiveBusinessRule4xxStatus(res.status)` es `true` (ej. `403 "Solo se pueden editar opciones de grupo en ítems PENDIENTE."`), **NO** hacer `remainingLocal.push(op)`: mover la operación a `appendLocalQuarantinedOps(...)`, limpiar su entrada en `failedLanOpRetriesRef`/`syncBlockedDetailsRef` y actualizar `quarantinedOpsCount` (suma de cuarentenas LAN + locales).
  3. **Fix Bug 5(a) (Recuperación automática `reconnectTimer` + `/api/health`):**
     - En `syncBidirectionalWithCloud` (`L2237`): calcular `recentlyHealthy` **solo** cuando `isOnlineRef.current && syncDiagnosticsRef.current.lastHealthCheck !== null && syncDiagnosticsRef.current.phase !== 'WAITING_BACKOFF'`; si la terminal está en `isOnline: false`, `lastHealthCheck === null` o `WAITING_BACKOFF`, ejecutar siempre la sonda `/api/health` y registrar `lastHealthCheck`.
     - En `scheduleReconnectCheck` (`L2800–L2816`): si `circuit.isOpen && circuit.nextProbeAtMs`, programar el timer exactamente a `Math.max(1000, circuit.nextProbeAtMs - Date.now() + 150)`; si `!isOnlineRef.current && !circuit.isOpen`, sondear en `5_000 ms` en lugar de `15_000..300_000 ms` (cuando `isOnlineRef.current === true` y colas en `0`, hace `0` peticiones de red, preservando `WP-CLOUD-OPT-01..02`).
     - Escuchar `POS_CLOUD_CIRCUIT_READY_EVENT` además de `POS_CLOUD_CIRCUIT_CLOSED_EVENT` para despertar `syncBidirectionalWithCloud()` apenas expire el cooldown `OPEN -> HALF_OPEN`.
     - Quitar `isOnline` y `lanConnected` del array de dependencias del `useEffect` del `setInterval` de polling (`L1737–L1738`) para no reiniciar el reloj de polling en cada transición de estado.
  4. **Integración UX 3 (Toast de impresora, Badge junto a `En línea` y switch en menú `⋮`):**
     - Retirar el banner rojo fijo superior (`L5833–L5863`) que empujaba todo el layout.
     - Añadir estados locales `printToastVisible` (se pone en `true` automáticamente cuando aumenta `failedPrints.length` o cambia el último `failedPrints[n-1].id` y `!mutePrinterAlerts`) y `mutePrinterAlerts` (hidratado desde `POS_MUTE_PRINTER_ALERTS_KEY`).
     - Renderizar `<PosPrintPendingBadge />` junto al indicador `En línea` en el `<header>` (tanto en la barra móvil `< lg` como en la barra escritorio `>= lg`) cuando `failedPrints.length > 0 && (!printToastVisible || mutePrinterAlerts)`.
     - Renderizar `<PosPrintErrorToast />` flotante (`fixed bottom-4 right-4 z-50 max-w-md`) con `onRetryAll`, `onDiscardAll` y `onHide={() => setPrintToastVisible(false)}`.
     - Añadir en el menú `⋮` (`showMoreToolsMenu`, junto a `"Mostrar atajos en botones"`) el switch/checkbox `"Silenciar alertas de impresora en esta PC"`, persistiendo en `localStorage` (`POS_MUTE_PRINTER_ALERTS_KEY`) y ocultando el toast activo al activarse.
- **Cambios quirúrgicos en `components/pos/PosSyncInspectorDrawer.tsx`:**
  - En `refreshInspector`: cargar siempre `localQuarantined = loadLocalQuarantinedOps()` **antes** del `if (!effectiveLanHost)`, fusionándolo con `qRes.quarantinedOps` (si hay `effectiveLanHost`) para que `quarantinedOps` y el JSON de diagnóstico (`queues.quarantinedOps`) reflejen las cuarentenas locales también en terminales con `effectiveLanHost === ""`.
  - Permitir `Reintentar` (reencolando vía callback opcional o evento / almacenamiento local) y `Descartar` (`removeLocalQuarantinedOp`) sobre ítems de cuarentena local.
- **Validación de etapa:** `npx tsc --noEmit`
- **Instrucción para Helium Medium:** *Al terminar esta etapa, responde en máximo 5 líneas indicando los 2 archivos modificados y el resultado de `npx tsc --noEmit`.*

---

## Etapa 6 — Limpieza de Encabezado en `"INGRESO POR PIN"` del Comandero (`UX 4`)

- **Archivos a modificar (2):**
  1. `components/pos/PosWaiterPinGate.tsx`
  2. `tests/comanderoMovementsAndWaiterSwitch.test.ts`
- **Cambios quirúrgicos:**
  1. En `components/pos/PosWaiterPinGate.tsx` (`L253–L280`):
     - Eliminar el badge `<span className="px-2 py-0.5 ...">Comandero de Salón · Pedidos</span>` (`L257–L259`).
     - Eliminar el separador `<span>·</span>` y el bloque de estado de conexión (`En línea (Nube)` / `Conectado a Principal (LAN)` / `Modo Local`, `L265–L278`), dejando únicamente `<p className="text-[11px] text-zinc-500">Terminal: <b>{terminalNombre}</b></p>` limpio debajo de `<ElianaBrandLogo variant="pos" ... />`.
     - Conservar las props opcionales `isOnline?: boolean` y `lanConnected?: boolean` en `PosWaiterPinGateProps` por compatibilidad de firma TypeScript sin renderizarlas en el encabezado.
  2. En `tests/comanderoMovementsAndWaiterSwitch.test.ts` (`L174`):
     - Actualizar la aserción estática `expect(gateSrc).toContain('Comandero de Salón · Pedidos')` a `expect(gateSrc).not.toContain('Comandero de Salón · Pedidos')` y `expect(gateSrc).not.toContain('En línea (Nube)')`.
- **Validación de etapa:** `npx vitest run tests/comanderoMovementsAndWaiterSwitch.test.ts`
- **Instrucción para Helium Medium:** *Al terminar esta etapa, responde en máximo 5 líneas indicando los 2 archivos modificados y el resultado del test Vitest.*

---

## Etapa 7 — Suite Vitest Focalizada, Compuertas de Calidad y Build Desktop Único

- **Archivo a crear (1):** `tests/posComanderoPoisonSyncAndUx.test.ts` `[NUEVO]`
- **Casos obligatorios a cubrir en la suite:**
  1. **Bug 1 (`usePosShiftAndHardware` + `PosAppShell`):** `resolveInitialHydratedPosConfig` hidrata `rolTerminal: 'COMANDERO'` y `effectiveLanHost === ""` desde el Render 1; contrato estático en `PosAppShell.tsx` verifica que `isComanderoMode && !activeWaiter` (`<PosWaiterPinGate`) se evalúa antes del bloqueo `"Verificando estado del turno..."` y que `!cur.effectiveLanHost` no invoca `lanGetState("", ...)`.
  2. **Bug 2 (`posOutboxSyncEngine` + `posOptimisticEngine`):**
     - `isDefinitiveBusinessRule4xxStatus` devuelve `true` para `400, 403, 404, 409, 422` y `false` para `401, 402, 408, 429, 500, 503, null`.
     - `appendLocalQuarantinedOps` / `removeLocalQuarantinedOp` mueven un `403` (`"Solo se pueden editar opciones de grupo en ítems PENDIENTE."`) a `eliana_pos_quarantined_ops_v1` sin pérdida de payload.
     - `buildSafeCloudCatalogAndTablesPayload` conserva `productos`, opciones de menú del día y `mesas` (preservando ocupación de órdenes locales activas) mientras mantiene `ordenes: undefined`.
  3. **Bug 5 (`posApiClient` + `PosAppShell`):**
     - Al expirar el cooldown `OPEN`, el circuit breaker transiciona a `HALF_OPEN` y emite `POS_CLOUD_CIRCUIT_READY_EVENT` sin intervención manual.
     - En standalone Tauri (`tauri.localhost`), `posFetch` usa `credentials: 'omit'` y cae a `invokeDesktopHttpProxy` incluso si `fetch()` falla tras `> 1500 ms` (`TypeError: Failed to fetch`), limpiando `If-None-Match`.
     - Contrato estático en `PosAppShell.tsx`: `/api/health` no se omite cuando `!isOnlineRef.current` o `phase === 'WAITING_BACKOFF'`, y el `useEffect` de polling periódico no se reinicia por cambios en `isOnline`/`lanConnected`.
  4. **UX 3 y UX 4 (`PosPrintErrorToast` + `PosWaiterPinGate`):**
     - Contrato de `PosPrintErrorToast.tsx`: clases `fixed bottom-4 right-4 z-50 max-w-md`, auto-hide `6000`, pausa con hover (`onMouseEnter`/`onMouseLeave`), `PosPrintPendingBadge`, persistencia de `eliana_pos_mute_printer_alerts_v1`, y ausencia del antiguo banner `bg-red-600 text-white px-4 py-2` en `PosAppShell.tsx`.
     - Contrato de `PosWaiterPinGate.tsx`: ausencia de `Comandero de Salón · Pedidos` y `En línea (Nube)`, presencia de `Terminal:` e `Ingreso por PIN`.

### Compuertas Obligatorias de Cierre (ejecutar en este orden exacto)

```powershell
npx tsc --noEmit
npx vitest run tests/posComanderoPoisonSyncAndUx.test.ts tests/comanderoMovementsAndWaiterSwitch.test.ts tests/posSyncStateAndSessionUsernameFix.test.ts tests/posCloudPollingPolicy.test.ts tests/posCircuitBreakerAndOnlineRaces.test.ts tests/posOutboxReconnectIntegrity.test.ts tests/offlineTicketPersistenceAndPushBeforePull.test.ts
git diff --check
npm run pos:build
```

> **Recordatorio estricto post-build:** **NO** ejecutar `npm run comandero:build:apk` ni `git push` hasta que el usuario valide el comportamiento en Desktop/Comandero y lo autorice explícitamente.
> **Instrucción para Helium Medium:** *Al terminar esta etapa final, responde en máximo 5 líneas con el resultado de `tsc`, `vitest`, `git diff --check`, `npm run pos:build` y la línea obligatoria de impacto de build.*

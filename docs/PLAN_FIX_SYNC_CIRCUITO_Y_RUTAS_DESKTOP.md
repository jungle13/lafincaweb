# AUDITORÍA Y PLAN DE ESTABILIZACIÓN — RECONEXIÓN SYNC, CIRCUITO, TORMENTA GET Y RUTAS DESKTOP

> **Proyecto:** ELIANA POS / La Finca  
> **Arquitecto:** Antigravity Carbon → **Ejecutor destino:** Helium Medium  
> **Referencia base:** `docs/PROJECT_CONTEXT.md`  
> **Alcance:** Desbloqueo de `SYNC_OUTBOX_BATCH` (`POST /api/pos`), cierre inmediato del Circuit Breaker en prueba manual, eliminación de tormenta `GET /api/pos*` + `/api/pos/cajas`, Inspector de Diagnóstico de Sincronización en vivo y erradicación definitiva de redirects/URLs `http://0.0.0.0:3000` en Desktop.

---

## 1. Diagnóstico Forense con Evidencia Exacta (`archivo:línea`)

### 1.1 Frente 1 — Atasco en `"Sincronizando"` / Modo Offline sin ejecutar `POST /api/pos` (`SYNC_OUTBOX_BATCH`)

La ausencia total de `POST /api/pos` mientras `localhost:3000` responde `200 OK` a decenas de `GET`, junto con el bloqueo visual en `"Sincronizando"` / `"Modo Offline"`, se produce por **cuatro defectos acoplados**:

1. **Inanición de timers de drenaje (`1.5s` y `4s`) + saturación del pool de 6 conexiones TCP de WebView2:**
   - En `components/pos/PosAppShell.tsx:1619`, `syncBidirectionalWithCloud` depende de `fetchPosState`. a su vez, `useEffect` en `components/pos/PosAppShell.tsx:1623-1664` incluye `syncBidirectionalWithCloud` en sus dependencias y en su cleanup ejecuta `clearInterval(reconnectTimer)` (`4000ms`) y `clearInterval(lanDrainTimer)` (`1500ms`).
   - Debido al bucle reactivo infinito de `cajasCatalogo` → `refreshTerminalCajas` → `setPosConfig` → `fetchPosState` (detallado en §1.2), `syncBidirectionalWithCloud` cambia de referencia cada `~250–400ms`, **reiniciando ambos `setInterval` continuamente antes de que lleguen a dispararse**.
   - Cuando `fetchPosState` intenta invocar `void syncBidirectionalFnRef.current?.()` en `components/pos/PosAppShell.tsx:910-912`, la tormenta de ~20 peticiones `GET /api/pos?scope=full` y `GET /api/pos/cajas` satura las **6 conexiones simultáneas HTTP/1.1 por origen (`localhost:3000`)** de Chromium/WebView2. La sonda inicial `posFetch('/api/health', { timeoutMs: 2500, bypassCircuit: true })` (`components/pos/PosAppShell.tsx:1396-1404`) hace cola detrás de los `GET scope=full` pesados, expira a los `2500ms` y **aborta silenciosamente en `catch { return; }` (`línea 1402`) antes de alcanzar `POST /api/pos` (`línea 1476`)**.

2. **Cerrojo permanente `lanConnected = true` (trampa de auto-realimentación offline) y `syncingProgress` fuera de `finally`:**
   - En `components/pos/PosAppShell.tsx:1441`, `setSyncingProgress({ current: 0, total: totalOps })` activa el estado `"Sincronizando"`, pero `setSyncingProgress(null)` se llama únicamente en `línea 1599` **fuera del bloque `finally` (`líneas 1610-1613`)**. Cualquier excepción intermedia deja `syncingProgress` pegado indefinidamente.
   - Peor aún: `syncBidirectionalWithCloud` ejecuta `setIsOnline(true)` en `components/pos/PosAppShell.tsx:1406`, pero **jamás ejecuta `setLanConnected(false)`**. La única línea de todo el archivo que limpia `setLanConnected(false)` es `components/pos/PosAppShell.tsx:928` dentro de `fetchPosState`, la cual es **inalcanzable** mientras `mustBlockCloud === true` (`shouldBlockCloudPayloadForPendingOutbox` en `lib/posOptimisticEngine.ts:868-877`), porque `components/pos/PosAppShell.tsx:909-925` fuerza `setLanConnected(true)` (`línea 921`) y hace `return` (`línea 924`).
   - Mientras quede `>= 1` operación pendiente, `lanConnected` permanece `true`. Al ejecutar cualquier acción en caja, `executePosAction` (`components/pos/PosAppShell.tsx:1291-1300`) y `PosOpenShiftGate` (`components/pos/PosAppShell.tsx:3767-3774`) evalúan `if (!navigator.onLine || !isOnline || lanConnected || ...)` → desvían la operación a `runLanFallback()`, que en `líneas 1235-1236` ejecuta **`setIsOnline(false); setLanConnected(true);`** y encola aún más operaciones offline.

3. **Bloqueo silencioso por backoff/freno transitivo, errores HTTP tragados y fórmula engañosa del badge superior:**
   - Si la primera operación del lote recibe un `4xx` y entra a `failedLanOpRetriesRef` (backoff exponencial hasta `60s` en `components/pos/PosAppShell.tsx:1533-1537`), `prepareDeterministicOutboxChunk` (`lib/posOutboxSyncEngine.ts:202-214`) propaga sus `entityKeys` (`sesion:...`, `orden:...`) a `clientBlockedEntities` y devuelve `preparedOps = []`. En `components/pos/PosAppShell.tsx:1465-1470` el ciclo hace `break` **sin enviar `POST /api/pos` ni registrar motivo alguno**.
   - Si `POST /api/pos` (`SYNC_OUTBOX_BATCH`) responde `!batchRes.ok` (ej. `401`, `403`, `500`) o lanza excepción, `components/pos/PosAppShell.tsx:1554-1557` asigna `networkBreak = true` en silencio absoluto (cero `lastSyncError`, cero toast), y en `Paso 1B` (`líneas 1590-1593`) re-encola `remainingLocal` también sin guardar el error.
   - En el header (`components/pos/PosAppShell.tsx:3938-3953` y `4079-4101`), la condición visual es `isOnline && pendingLanCount === 0 && offlineQueue.length === 0`. Aunque `isOnline` sea `true` y `localhost:3000` responda `200 OK`, cualquier operación pendiente o retenida pinta el badge en ámbar con tooltip **`Modo Offline LAN (N pend.)`**, sin distinguir entre *Offline real*, *Online con cola pendiente/backoff* o *Error de sincronización*.

4. **Brechas en Rust `LanStore` / puente LAN (`seq` omitido, fallo silencioso en `/lan/pending` y desalineación con SQLite `sync_outbox`):**
   - `LanStore::apply_and_queue_action` (`src-tauri/src/main.rs:6454, 8264-8267`) calcula `seq = self.next_persistent_seq("off_op_seq")`, pero solo inyecta `"op_id"` y `"queuedAt"` en `op_json` (**no inserta `"seq": seq`**), haciendo que `sortOpsFifo` en `lib/posOutboxSyncEngine.ts:157-169` detecte `hasAnySeq === false` y no ordene explícitamente por `seq`.
   - `LanStore::read_pending_ops` (`src-tauri/src/main.rs:6226-6235`) lee únicamente `kv_snapshot.pendingOps` en RAM/JSON sin reconciliar filas `status = 'PENDING'` huérfanas en SQLite `sync_outbox` (`src-tauri/src/local_db.rs:103-115, 718`).
   - `lanGetPendingOps` (`lib/posHardwareBridge.ts:1390-1405`) captura cualquier `!res.ok` (ej. `421 Misdirected Request` en `src-tauri/src/main.rs:8589` si `resolveDesktopCajaRoleAndLanHost` en `hooks/pos/usePosShiftAndHardware.ts:137-144, 529-539` evaluó temporalmente `SECUNDARIA` con `ipLocal = ''`) o timeout de `2500ms` y **devuelve `[]` sin reportar error de lectura del outbox local**.

---

### 1.2 Frente 2 — Tormenta de Peticiones `GET /api/pos?scope=full`, `/api/pos/cajas` y `caja=Caja Principal`

1. **Culpable exacto de `GET /api/pos?fecha=2026-12-21&caja=Caja%20Principal` (sin `scope` y sin `device_id`):**
   - **`components/desktop/DesktopCloseGuard.tsx:71-90`** (montado globalmente en `app/layout.tsx:62` en toda página Next.js y en toda ventana secundaria `suite_*` abierta desde Desktop):
     - En `línea 73` llama `getTerminalCajaNombre()` (`lib/empresaConfig.ts:243-250`), cuyo fallback por defecto es literalmente `'Caja Principal'` (Title Case, distinto de `'CAJA PRINCIPAL'`).
     - En `línea 75` ejecuta `fetch('/api/pos?fecha=${encodeURIComponent(fecha)}&caja=${encodeURIComponent(caja)}', { cache: 'no-store' })` **sin `scope` y sin `device_id`**.
     - En `app/api/pos/route.ts:256-257`, la ausencia de `scope` cae en **`scope = 'full'`**, disparando la hidratación completa de 15+ tablas de catálogo, insumos y jerarquía contable solo para leer `Boolean(data?.sesionActiva && data.sesionActiva.estado === 'ABIERTA')` (`DesktopCloseGuard.tsx:80`).

2. **Culpable exacto de la ráfaga en bucle `10x GET /api/pos/cajas` y `7x GET /api/pos?scope=full&caja=CAJA%20PRINCIPAL`:**
   - **Bucle reactivo auto-alimentado entre `hooks/pos/usePosShiftAndHardware.ts` y `components/pos/PosAppShell.tsx`:**
     1. `refreshTerminalCajas` (`hooks/pos/usePosShiftAndHardware.ts:441-511`) declara **`cajasCatalogo` en su array de dependencias (`línea 510`)** y, al recibir respuesta de `/api/pos/cajas`, invoca `syncCatalogoAndBoundCaja(cat)` (`línea 464`), la cual llama incondicionalmente `setCajasCatalogo(cat)` (`línea 390`) creando una nueva referencia de array.
     2. Al recrearse `refreshTerminalCajas`, se re-ejecutan de inmediato **dos efectos** que dependen de su identidad:
        - `hooks/pos/usePosShiftAndHardware.ts:513-583` (`useEffect(..., [refreshTerminalCajas, isLanHostedWeb])`), que vuelve a llamar `setPosConfig(cfg)` (`línea 542`, nueva referencia de objeto desde `JSON.parse`) y lanza otro `refreshTerminalCajas(dId, ip)` (`línea 581`).
        - `components/pos/PosAppShell.tsx:1667-1680` (`useEffect(..., [..., refreshTerminalCajas])`), cuyo `sendBeat()` inicial (`línea 1677`) lanza un **segundo** `refreshTerminalCajas(deviceId, effectiveIp)` en paralelo.
     3. Cada `setPosConfig(...)` (sumado a `/api/empresa` en `PosAppShell.tsx:658-659`, `setDeviceId` y `setIpLocal`) invalida `fetchPosState` (`components/pos/PosAppShell.tsx:1044`, que depende del objeto `posConfig` entero y de `ipLocal`), disparando `useEffect(() => { void fetchPosState('full'); }, [fetchPosState])` (`components/pos/PosAppShell.tsx:1048-1050`).
     4. En `components/pos/PosAppShell.tsx:864`, el cerrojo single-flight ignora `scope === 'full'` (`if (scope === 'live' && fetchPosInFlightRef.current) return;`). Cuando cada `GET /api/pos?scope=full` termina, `applyPosPayload` (`components/pos/PosAppShell.tsx:833`) vuelve a invocar `syncCatalogoAndBoundCaja(data.cajasCatalogo)`, cerrando el ciclo infinito `scope=full` ↔ `/api/pos/cajas`.

---

### 1.3 Frente 3 — Botón `Probar` y Cierre Inmediato del Circuit Breaker

1. **Bloqueo del botón manual `Probar` por su propio circuit breaker:**
   - En `components/pos/ElianaLauncherSettingsModal.tsx:68-91` (sección *Servidor Nube y Periféricos*, `línea 335`), `handleTestServer()` ejecuta `posFetch('/api/health', { cache: 'no-store', timeoutMs: 5000 })` (`línea 75`) **sin `bypassCircuit: true`**.
   - Si la app arrancó sin `localhost:3000`, los sondeos previos abrieron el circuito en memoria (`POS_CLOUD_CIRCUIT_COOLDOWN_MS = 15_000` en `lib/posApiClient.ts:404`). Por ello `posFetch` (`lib/posApiClient.ts:675-677`) aborta en `0ms` lanzando `PosCloudUnavailableError` (`"Servidor en nube temporalmente no disponible (circuito abierto)."` en `línea 419`) aunque `localhost:3000` ya esté arriba.
2. **Falta de cierre del circuito y falta de disparo `forceNow` tras `200 OK`:**
   - Ni `handleTestServer()` (`ElianaLauncherSettingsModal.tsx:78-80`) ni `posFetch()` (`lib/posApiClient.ts:696-700`) llaman a `recordPosCloudSuccess()` / `resetPosCloudCircuit()` cuando `/api/health` o `/api/pos` responden `200 OK`. El circuito queda en `HALF_OPEN` con `failureCount >= 1` (`lib/posApiClient.ts:453-459, 490-491`), donde cualquier micro-fallo lo reabre al primer intento, y tampoco emite señal para forzar `syncBidirectionalWithCloud({ forceNow: true })` limpiando backoffs locales.
   - Adicionalmente, los otros selectores de URL de servidor (`pos-desktop/main.tsx:699-707` y `components/pos/PosFirstTimeTerminalWizard.tsx:573-582`) guardan `DESKTOP_SERVER_URL_KEY` sin normalizar la URL ni resetear el circuito.

---

### 1.4 Frente 4 — Ceguera Operativa (Falta de Inspector de Diagnóstico de Sincronización)

- Hoy el badge superior de `components/pos/PosAppShell.tsx:3933-3955` (móvil/tablet) y `4075-4114` (escritorio) ejecuta `onClick={() => void syncBidirectionalWithCloud()}` directamente, sin exponer:
  - El estado del circuit breaker (`getPosCloudCircuitState()`), URL base activa (`getPosCloudBaseUrl()`) ni latencia/resultado del último `/api/health`.
  - La fase exacta del motor (`IDLE`, `PROBING_HEALTH`, `DRAINING_LAN_OUTBOX`, `DRAINING_LOCAL_QUEUE`, `PULLING_SNAPSHOT`, `BACKOFF_WAITING`, `ERROR`) ni el último error HTTP/red/endpoint con timestamp.
  - La lista combinada de operaciones pendientes (`LanStore` `/lan/pending` + `offlineQueue`) y en cuarentena (`/lan/pending/quarantine`) con `seq`, resumen de negocio legible, intentos, cuenta regresiva de `nextRetryAt` o bloqueo causal `BLOQUEADA POR PADRE (<entidad>)`, y acciones seguras (*Reintentar ahora*, *Copiar diagnóstico JSON*, *Descartar operación en cuarentena* con confirmación inline).

---

### 1.5 Frente 5 — Error `http://0.0.0.0:3000/admin-pos` al Abrir Módulos No-POS desde Escritorio

1. **Causa raíz exacta (Servidor Next.js con `-H 0.0.0.0` + `NextResponse.redirect(..., req.url)`):**
   - `package.json:6` (`"dev": "next dev -H 0.0.0.0"`) y `package.json:8` (`"start": "next start -H 0.0.0.0"`) levantan Next.js escuchando en `0.0.0.0:3000` para permitir acceso LAN.
   - Al abrir cualquier módulo `WEB_SUITE` (ej. *Admin POS*, *Compras*, *Inventario*, *Libro de Caja*) desde `ElianaDesktopHub.tsx`, `pos-desktop/main.tsx:347-365` abre `${base}/api/auth/sso?token=<jwt>&next=%2Fadmin-pos` mediante `openSuiteModuleWindow` (`src-tauri/src/main.rs:9484-9527`) u `openExternalBrowser` (`src-tauri/src/main.rs:9604`).
   - En **`app/api/auth/sso/route.ts:14, 19, 27`**, el servidor ejecuta:
     ```ts
     const res = NextResponse.redirect(new URL(targetPath, req.url));
     ```
   - Cuando Next.js 14 corre con `-H 0.0.0.0`, `req.url` dentro del Route Handler toma el host de bind **`http://0.0.0.0:3000/api/auth/sso?...`**, por lo que `NextResponse.redirect` responde `HTTP 307` con **`Location: http://0.0.0.0:3000/admin-pos`**.
   - En Windows (Winsock + Chromium/WebView2), `0.0.0.0` (`INADDR_ANY`) no es una IP destino enrutable para sockets cliente (`ERR_ADDRESS_INVALID` → *"Vaya… no se puede acceder a esta página"*), y además invalida la cookie `la_finca_token` emitida para el host `localhost`.

2. **Brechas adicionales en Cliente Desktop y Puente Rust:**
   - `getApiBaseUrl()` en `lib/posApiClient.ts:40-50` no reescribe `0.0.0.0` / `[::]` → `localhost`, y si el usuario ingresa `localhost:3000`, `127.0.0.1:3000` o `192.168.x.x:3000` sin esquema `http://`, le antepone **`https://`** (`línea 45`), rompiendo conexiones HTTP locales.
   - `components/admin-pos/AdminDispositivosCocinaTab.tsx:479-488` (renderizado dentro de `PosTerminalSettingsModal.tsx:728` en Desktop) usa `<a href="/cocina" target="_blank">`, apuntando en Tauri a `http://tauri.localhost/cocina` (ruta inexistente en el bundle Vite Desktop) en vez de abrir la URL normalizada del servidor cloud/local.
   - `open_suite_module_window` (`src-tauri/src/main.rs:9484-9527`) y `open_external_browser` (`src-tauri/src/main.rs:9604`) no aplican saneamiento defensivo de `0.0.0.0` → `localhost` antes de navegar.

---

## 2. Plan de Trabajo Compacto y Atómico para Helium Medium (`WP-SYNC-01` .. `WP-SYNC-03`)

> **Restricción transversal obligatoria (Vite Desktop & APK):**  
> Ningún archivo compartido importado directa o transitivamente por `pos-desktop/main.tsx` o `comandero-apk/main.tsx` (`components/pos/*`, `components/admin-pos/AdminDispositivosCocinaTab.tsx`, `hooks/pos/*`, `lib/pos*`) puede contener imports de `next/*` (`next/navigation`, `next/link`, `next/image`, `next/server`).

---

### `WP-SYNC-01` — Desbloqueo de `syncBidirectionalWithCloud`, Cierre Inmediato del Circuito (`Probar` + `forceNow`) y Fin de la Tormenta `GET`

#### Archivos exactos a modificar
1. `lib/posApiClient.ts`
2. `lib/posOutboxSyncEngine.ts`
3. `lib/posHardwareBridge.ts`
4. `src-tauri/src/local_db.rs`
5. `src-tauri/src/main.rs`
6. `hooks/pos/usePosShiftAndHardware.ts`
7. `components/desktop/DesktopCloseGuard.tsx`
8. `components/pos/ElianaLauncherSettingsModal.tsx`
9. `components/pos/PosAppShell.tsx`

#### Especificación técnica exacta
1. **Circuit Breaker consistente y eventos de reconexión (`lib/posApiClient.ts`):**
   - Añadir listener/suscripción ligera o `CustomEvent` global `POS_CLOUD_FORCE_SYNC_EVENT = 'eliana-pos-force-cloud-sync'`.
   - En `posFetch` (`líneas 656-725`): cuando una petición a `/api/health` o `GET /api/pos` (cualquier ruta `/api/pos` o `/api/health`) responda `res.ok` (`200..299`) con `Content-Type` JSON válido (o tras validación JSON en `/api/health`), cerrar el circuito llamando `recordPosCloudSuccess()` de forma consistente (incluyendo las respuestas devueltas por `invokeDesktopHttpProxy` en `línea 721`).
   - Exportar helper `probePosCloudHealthAndResetCircuit(serverUrlOverride?: string): Promise<{ ok: boolean; latencyMs: number; status?: number; baseUrl: string; error?: string }>` que:
     - Normalice y persista `serverUrlOverride` si se provee.
     - Llame `posFetch('/api/health', { cache: 'no-store', timeoutMs: 5000, bypassCircuit: true })`.
     - Si `res.ok && data?.ok`, ejecute `resetPosCloudCircuit()` / `recordPosCloudSuccess()` inmediatamente y dispare `window.dispatchEvent(new CustomEvent(POS_CLOUD_FORCE_SYNC_EVENT, { detail: { forceNow: true } }))`.

2. **Botón `Probar` con `bypassCircuit: true` + `forceNow` (`components/pos/ElianaLauncherSettingsModal.tsx`):**
   - En `handleTestServer` (`líneas 68-91`), usar `probePosCloudHealthAndResetCircuit(serverUrl)` para ignorar `OPEN`, cerrar el circuito en `0ms` al recibir `200 OK`, mostrar `Conectado correctamente (${ms} ms) — ${host}` y disparar la sincronización inmediata sin esperar el cooldown de `15s`.
   - Al guardar URL en `ElianaLauncherSettingsModal.tsx:93-104` (y en `pos-desktop/main.tsx:700-704`), invocar `resetPosCloudCircuit()` y emitir `POS_CLOUD_FORCE_SYNC_EVENT`.

3. **Eliminación total de la tormenta de `GET /api/pos?scope=full`, `/api/pos/cajas` y `caja=Caja Principal`:**
   - **`hooks/pos/usePosShiftAndHardware.ts`:**
     - Guardar `cajasCatalogoRef = useRef<PosCaja[]>(cajasCatalogo)` sincronizado para **eliminar `cajasCatalogo` de las dependencias de `refreshTerminalCajas` (`línea 510`)**.
     - En `syncCatalogoAndBoundCaja` (`líneas 389-407`), comparar huella serializada ligera (`id|nombre|es_principal|tipo_terminal|device_id|ip_local|impresora_recibos_id|impresora_comandas_id|monedero_dispositivo_id`) antes de llamar `setCajasCatalogo`, devolviendo `prev` si no hubo cambios reales.
     - Añadir deduplicación single-flight (`refreshCajasInFlightRef`) + cooldown mínimo (`2500ms` salvo `opts?.force === true`) en `refreshTerminalCajas`.
     - En `useEffect` de bootstrap (`líneas 513-583`), ejecutar **una sola vez al montar** (sin re-dispararse por recreación de `refreshTerminalCajas`) y evitar `setPosConfig(cfg)` si los campos efectivos no cambiaron.
   - **`components/pos/PosAppShell.tsx`:**
     - Estabilizar `fetchPosState` (`líneas 847-1045`): leer `posConfig`, `ipLocal`, `deviceId`, `cajaNombre` y `effectiveLanHost` desde un `posRuntimeRef` actualizado en cada render (o depender únicamente de primitivas estables `isLanHostedWeb`, `cajaNombre`, `deviceId`, `posConfig.rolTerminal`, `effectiveLanHost`) para que cambios irrelevantes en `posConfig` o `/api/empresa` (`línea 659`) **no recreen `fetchPosState` ni `syncBidirectionalWithCloud`**.
     - Proteger `fetchPosState('full')` contra ráfagas concurrentes: reemplazar `if (scope === 'live' && fetchPosInFlightRef.current) return;` (`línea 864`) por single-flight compartido por `scope` (`fetchFullPromiseRef` para `'full'` y `fetchLiveInFlightRef` para `'live'`), más cooldown de `1500ms` para `'full'` automático salvo `opts?.force === true`.
     - En el efecto de montaje (`líneas 1048-1050`), disparar la carga inicial controlada solo cuando `cajaNombre` cambie realmente (evitando ráfagas duplicadas en el arranque).
   - **`components/desktop/DesktopCloseGuard.tsx`:**
     - En `líneas 62-90`: si `pathname?.startsWith('/pos')` o `pathname?.startsWith('/comandero')`, **no hacer polling HTTP** a `/api/pos` (ya recibe `eliana-shift-state-changed` en vivo desde `PosAppShell`).
     - Si `!isTauriDesktop()`, no ejecutar el `setInterval` de `/api/pos` en páginas administrativas web; y cuando sí corra en Tauri fuera de `/pos` (y solo en la ventana `main`, nunca en ventanas secundarias `suite_*`), consultar con **`scope=live`** y `device_id` (`posFetch('/api/pos?fecha=...&caja=...&scope=live&device_id=...')`), jamás sin `scope`.

4. **Blindaje de `syncBidirectionalWithCloud`, `seq` determinístico y reconciliación `LanStore` (`PosAppShell.tsx`, `posOutboxSyncEngine.ts`, `posHardwareBridge.ts`, `local_db.rs`, `main.rs`):**
   - **Rust (`src-tauri/src/main.rs` y `src-tauri/src/local_db.rs`):**
     - En `LanStore::apply_and_queue_action` (`src-tauri/src/main.rs:8264-8267`), insertar explícitamente `"seq": seq` en `op_obj` antes de persistir en `sync_outbox` y `pendingOps`.
     - Añadir `LocalPosDb::list_pending_outbox(&self) -> Vec<serde_json::Value>` (`SELECT seq, op_id, payload_json FROM sync_outbox WHERE status = 'PENDING' ORDER BY seq ASC`) y en `LanStore::new` / `LanStore::read_pending_ops` reconciliar cualquier operación `PENDING` en SQLite que falte en `root["pendingOps"]` (inyectando `"seq"` si faltaba).
     - En `LocalPosDb::get_quarantined_ops` (`src-tauri/src/local_db.rs:612-641`), incluir `"seq"` en el JSON retornado.
   - **Puente LAN (`lib/posHardwareBridge.ts`):**
     - Añadir `lanGetPendingOpsDetailed(ipCajaPrincipal)` que retorne `{ ok: boolean; pendingOps: Array<Record<string, unknown>>; status?: number; error?: string }` sin tragar fallos `421`/`401`/timeout (manteniendo `lanGetPendingOps` compatible encima).
   - **Motor puro (`lib/posOutboxSyncEngine.ts`):**
     - En `sortOpsFifo` (`líneas 157-169`), si una operación legada no trae `op.seq` numérico, extraer el sufijo numérico de `off-op-<ts>-<seq>` como fallback determinístico.
     - Soportar opción `ignoreBackoff?: boolean` en `prepareDeterministicOutboxChunk` (o limpiar `retryMap` antes cuando `forceNow === true`) y exponer en el resultado `blockedDetails: Record<string, { reason: 'BACKOFF' | 'PARENT_ENTITY'; parentEntity?: string; nextRetryAt?: number }>` para trazabilidad exacta.
   - **Orquestación (`components/pos/PosAppShell.tsx`):**
     - Cambiar firma a `syncBidirectionalWithCloud(opts?: { forceNow?: boolean })`. Si `opts?.forceNow === true`: llamar `resetPosCloudCircuit()`, limpiar `failedLanOpRetriesRef.current.clear()` y, si hay un sync en vuelo, encadenar una pasada inmediata al terminar.
     - Escuchar `POS_CLOUD_FORCE_SYNC_EVENT` en `window` para disparar `void syncBidirectionalWithCloud({ forceNow: true })`.
     - Si `fetchPosState` acaba de confirmar `200 OK` hace `< 5s` (`lastCloudOkAtRef`), o si `opts?.forceNow` ya validó `/api/health`, permitir continuar el drenaje sin abortar por un timeout espurio de `2.5s` en `/api/health` (subiendo el timeout de `/api/health` en reconexión a `4500ms`).
     - En Tauri Desktop, si `effectiveLanHost === '127.0.0.1:4545'` (o `isPrincipal`), leer siempre `lanGetPendingOpsDetailed(effectiveLanHost)` para que ninguna fluctuación transitoria de `rolTerminal` deje operaciones locales sin drenar; si `lanGetPendingOpsDetailed` devuelve `ok: false`, registrar el error exacto en el estado de diagnóstico en vez de asumir `0` pendientes.
     - **Garantía `try / finally`:** mover `setSyncingProgress(null)` **dentro del `finally`** (`líneas 1610-1613`) para que sea imposible quedar pegado en `"Sincronizando"`.
     - **Desbloqueo de `lanConnected`:** en cuanto `afterAckOpsLength === 0 && remainingLocalLength === 0` tras confirmar salud cloud, forzar `setIsOnline(true); setLanConnected(false);` antes y después de `await fetchPosState('full', { force: true })`. Y si aún quedan operaciones en backoff (`afterAckOpsLength > 0`), mantener `mustBlockCloud` para proteger el snapshot de lectura, pero permitir que `syncBidirectionalWithCloud` registre exactamente qué `op_id` está en backoff/error sin bloquear el drenaje ni dejar `syncingProgress` colgado.

---

### `WP-SYNC-02` — Panel / Inspector de Diagnóstico de Sincronización en Vivo (1 Clic en Badge Superior)

#### Archivos exactos a crear o modificar
1. **Crear:** `components/pos/PosSyncInspectorDrawer.tsx` (100% libre de imports `next/*`, compatible con tema `LIGHT`/`DARK` y scroll controlado `flex-1 min-h-0 overflow-y-auto`)
2. **Crear:** `lib/posSyncDiagnostics.ts` (tipos puros + formateador legible de operaciones del outbox `summarizeOutboxOperation(op)` y builder de payload JSON exportable, cero React/Next)
3. **Modificar:** `src-tauri/src/local_db.rs`
4. **Modificar:** `src-tauri/src/main.rs`
5. **Modificar:** `lib/posHardwareBridge.ts`
6. **Modificar:** `components/pos/PosAppShell.tsx`

#### Especificación técnica exacta
1. **Descarte seguro de ítems exclusivamente en cuarentena (Rust + Bridge):**
   - En `src-tauri/src/local_db.rs`, agregar `pub fn discard_quarantined_op(&self, op_id: &str) -> bool` que ejecute `DELETE FROM sync_outbox WHERE status = 'QUARANTINE' AND op_id = ?1` (retorna `rows_affected > 0`; jamás borra filas `PENDING`).
   - En `src-tauri/src/main.rs`, agregar `LanStore::discard_quarantined_op(&self, op_id: &str)` y la ruta HTTP `POST /lan/pending/discard-quarantine` (`{ op_id }`) → `{ success, quarantinedCount }`.
   - En `lib/posHardwareBridge.ts`, exportar `lanDiscardQuarantinedOp(ipCajaPrincipal: string, opId: string)`.

2. **Resumen legible y modelo de telemetría (`lib/posSyncDiagnostics.ts`):**
   - Definir `PosSyncTelemetryState`:
     - `phase`: `'IDLE' | 'PROBING_HEALTH' | 'DRAINING_LAN' | 'DRAINING_LOCAL' | 'PULLING_STATE' | 'WAITING_BACKOFF' | 'ERROR'`
     - `lastHealthCheck`: `{ ok: boolean; status: number | null; latencyMs: number | null; checkedAtIso: string; error?: string | null } | null`
     - `lastSyncError`: `{ endpoint: string; httpStatus?: number | null; message: string; timestampIso: string; opId?: string | null } | null`
     - `lastSuccessAtIso`: `string | null`
   - Función pura `summarizeOutboxOperation(op)`: traduce cualquier payload (`FACTURAR_ORDEN`, `ABRIR_O_AGREGAR_ORDEN`, `ABRIR_TURNO_CAJA`, `MOVIMIENTO_EFECTIVO_CAJA`, `REGISTRAR_ABONO_CREDITO`, `CREAR_CLIENTE_POS`, `CREAR_INSUMO_RAPIDO_POS`, `ENVIAR_COMANDA`, `ANULAR_ITEM_ORDEN`, etc.) a una etiqueta humana concisa (ej. `Factura OFF-CAJA1-261221-0003 · Mesa 4 · $48.500 · Juan Pérez` o `Salida F8 RC-OFF-261221-0002 · Cilantro · $12.000`).

3. **Rediseño semántico del Badge Superior + Drawer Inspector (`PosAppShell.tsx` + `PosSyncInspectorDrawer.tsx`):**
   - **Estados claros en el badge superior (`PosAppShell.tsx:3933, 4075`):**
     - `Sincronizando X/Y` (azul, solo mientras hay transferencia HTTP real activa).
     - `Cuarentena (N)` (rojo, si `quarantinedOpsCount > 0`).
     - `Error Sync (N pend.)` / `En espera reintento (N)` (ámbar, si `isOnline` pero hay `pendingTotal > 0` o `lastSyncError`).
     - `Offline LAN (N pend.)` (ámbar/gris, cuando `!isOnline` o circuito `OPEN`).
     - `En línea` (esmeralda, cuando `isOnline && pendingTotal === 0 && quarantinedOpsCount === 0`).
   - **Acción de 1 clic sobre el badge:** abre `<PosSyncInspectorDrawer>` mostrando en vivo (refresco automático cada `1s` mientras esté abierto):
     1. **Tarjeta Circuito Cloud y Salud:** estado `CLOSED` / `OPEN` (con cuenta regresiva en segundos `nextProbeAtMs - now`) / `HALF_OPEN`, `URL Servidor` configurada (`getPosCloudBaseUrl()`), rol terminal + host LAN (`effectiveLanHost`) y último resultado/latencia de `/api/health`.
     2. **Paso actual y Último Error Exacto:** fase actual del motor y bloque destacado con mensaje exacto HTTP/backend/red, `httpStatus`, endpoint (`/api/health`, `POST /api/pos`, `GET /lan/pending`) y hora exacta.
     3. **Cola Viva (Pendientes + Cuarentena):** lista ordenada por `seq` combinando `/lan/pending`, `offlineQueue` y `/lan/pending/quarantine` con: `#seq`, `action`, resumen legible (`consecutivo` / `monto` / `cliente`), `attempts` (`count`), countdown de `nextRetryAt` o badge `BLOQUEADA POR PADRE (<entidad>)` / `CUARENTENA`, y `lastError` exacto por ítem.
     4. **Acciones operativas seguras:**
        - **`Reintentar sincronización ahora`**: ejecuta `resetPosCloudCircuit()` + limpia `failedLanOpRetriesRef` + `syncBidirectionalWithCloud({ forceNow: true })`.
        - **`Copiar diagnóstico JSON`**: copia al portapapeles el snapshot estructurado completo (sin tokens ni PINs sensibles) con confirmación visual `"Copiado"`.
        - **`Reintentar` / `Descartar operación en cuarentena`**: disponible únicamente para ítems con estado `QUARANTINE`, exigiendo confirmación inline de 2 pasos (`¿Confirmar descarte definitivo? [Sí, descartar] [Cancelar]`) antes de invocar `lanDiscardQuarantinedOp`.

---

### `WP-SYNC-03` — Erradicación Definitiva de `0.0.0.0:3000` en Navegación Desktop + Suite Completa de Verificación

#### Archivos exactos a crear o modificar
1. `lib/posApiClient.ts`
2. `app/api/auth/sso/route.ts`
3. `pos-desktop/main.tsx`
4. `components/admin-pos/AdminDispositivosCocinaTab.tsx`
5. `src-tauri/src/main.rs`
6. **Crear tests unitarios:** `tests/posSyncAndDesktopUrl.test.ts`

#### Especificación técnica exacta
1. **Normalización estricta de URLs Cloud/Local en cliente (`lib/posApiClient.ts`):**
   - Implementar función pura exportada `normalizePosCloudOrigin(rawUrl?: string | null): string`:
     - Si está vacío, retornar `DEFAULT_CLOUD_ORIGIN`.
     - Si no incluye `http://` ni `https://`: inferir **`http://`** cuando el host sea `localhost`, `127.0.0.1`, `0.0.0.0`, `[::1]`, `[::]`, IPv4 privada RFC1918 (`10.*`, `192.168.*`, `172.16..31.*`), `.local` o incluya `:puerto` explícito; inferir `https://` para dominios públicos.
     - Si `parsed.hostname` es `'0.0.0.0'`, `'::'` o `'[::]'`, reescribir `parsed.hostname = 'localhost'` conservando protocolo y `:port` (ej. `http://0.0.0.0:3000` → **`http://localhost:3000`**).
   - Exportar `getPosCloudBaseUrl(): string` (que siempre devuelve el origen web normalizado, incluso para construir enlaces externos desde Tauri) y hacer que `getApiBaseUrl()` delegue en `normalizePosCloudOrigin`.
   - Exportar `buildDesktopSuiteSsoUrl(targetPath: string, token?: string | null): string` que construya `${getPosCloudBaseUrl()}/api/auth/sso?token=...&next=...` (o `${getPosCloudBaseUrl()}${safePath}` si no hay token), garantizando `0` apariciones de `0.0.0.0` o `tauri.localhost`.

2. **Resolución segura de origen público en redirects de Next.js (`app/api/auth/sso/route.ts`):**
   - Crear helper `resolveSafeRedirectOrigin(req: NextRequest): string`:
     - Leer `x-forwarded-host` o `host` (`req.headers.get('x-forwarded-host') || req.headers.get('host')`, tomando el primer valor si viene separado por comas) y `x-forwarded-proto` (o protocolo de `req.nextUrl.protocol`, fallback `http:`).
     - Si el hostname extraído (o el fallback de `req.nextUrl`) es `0.0.0.0`, `::` o `[::]`, reemplazarlo siempre por **`localhost`** preservando el puerto (`:3000`).
   - Reemplazar las 3 llamadas `new URL(..., req.url)` en `app/api/auth/sso/route.ts:14, 19, 27` por `new URL(safePath, resolveSafeRedirectOrigin(req))`, preservando además la coincidencia exacta de dominio (`localhost`) para la cookie `HttpOnly` `la_finca_token`.

3. **Enlaces a módulos externos desde Desktop (`pos-desktop/main.tsx`, `AdminDispositivosCocinaTab.tsx`, `src-tauri/src/main.rs`):**
   - En `pos-desktop/main.tsx:340-368` (`handleOpenModule`), usar `buildDesktopSuiteSsoUrl(mod.href, getStoredDesktopToken())`, manteniendo la apertura en ventana Tauri dedicada `suite_<module_key>` (`openSuiteModuleWindow`) o navegador del sistema (`openExternalBrowser`) sin reemplazar ni romper jamás el WebView principal del POS/Hub.
   - En `components/admin-pos/AdminDispositivosCocinaTab.tsx:479-488` (botón *Abrir Pantalla Cocina Kanban*), cuando `isTauriDesktop()` sea `true`, interceptar el clic y abrir `buildDesktopSuiteSsoUrl('/cocina', getStoredDesktopToken())` vía `openSuiteModuleWindow({ moduleKey: 'COCINA_KDS', title: 'Cocina Kanban (KDS)', url })` en vez de navegar a `/cocina` relativo sobre `tauri.localhost`.
   - Defensa en profundidad en Rust (`src-tauri/src/main.rs:9484-9527` `open_suite_module_window` y `9604` `open_external_browser`): añadir helper `sanitize_outbound_desktop_url(&url)` que reemplace host `0.0.0.0` → `localhost` en `tauri::Url` antes de abrir la ventana o el navegador del sistema, con test unitario en `#[cfg(test)]`.

4. **Suite completa de pruebas y verificación obligatoria de cierre:**
   - Crear `tests/posSyncAndDesktopUrl.test.ts` (Vitest) cubriendo:
     - `normalizePosCloudOrigin` y `buildDesktopSuiteSsoUrl` (`http://0.0.0.0:3000/admin-pos` → `http://localhost:3000/admin-pos`, `localhost:3000` sin esquema → `http://localhost:3000`, `192.168.1.50:3000`, dominios HTTPS).
     - `resolveSafeRedirectOrigin` del SSO cuando `req.url` es `http://0.0.0.0:3000/api/auth/sso?...` con header `Host: localhost:3000` y con `Host: 0.0.0.0:3000`.
     - Circuit breaker: `probePosCloudHealthAndResetCircuit` haciendo bypass en estado `OPEN` y cerrando a `CLOSED` al recibir `200 OK`.
     - `prepareDeterministicOutboxChunk` con fallback de `seq` desde `off-op-<ts>-<seq>`, reporte de `blockedDetails` (`BACKOFF` vs `PARENT_ENTITY`) y desbloqueo inmediato con `ignoreBackoff: true` / `forceNow`.
     - `summarizeOutboxOperation` para tickets, turnos, gastos `F8`, abonos y clientes.
   - Ejecutar y dejar en verde las 6 compuertas:
     1. `npm run typecheck` (`tsc --noEmit` → 0 errores).
     2. `npm run test:unit` (Vitest en `tests/` → 100% pass).
     3. `cargo test --manifest-path src-tauri/Cargo.toml` (incluyendo tests de `seq`, `discard_quarantined_op` y `sanitize_outbound_desktop_url`).
     4. Auditoría estática de `0` imports `next/*` en todos los archivos importados por `pos-desktop/` y `comandero-apk/`.
     5. Los **3 builds** limpios: `npm run build`, `npm run pos:build:ui` y `npm run comandero:build:ui`.
     6. Actualización concisa de `docs/PROJECT_CONTEXT.md` (< 350 líneas) registrando `WP-SYNC-01..03`.

# PLAN MAESTRO DE REDUCCIÓN DRÁSTICA DE POLLING Y CONSUMO CLOUD (`WP-CLOUD-OPT-01..02`)

> **Fecha de auditoría:** 2026-12-26  
> **Modo de auditoría:** 100% Forense / Solo Lectura (0 ediciones a código fuente)  
> **Modelo ejecutor objetivo:** **Gemini Helium Medium**  
> **Línea base actual (Vercel / Supabase):** ~658,600 Function Invocations/mes · >4.2 h Fluid Active CPU/mes · ~5.27 GB Fast Origin Transfer/mes  
> **Meta proyectada post-ejecución:** **~42,300 Function Invocations/mes (-93.6%)** · **~0.35 h Fluid Active CPU/mes (-91.7%)** · **~0.28 GB Fast Origin Transfer/mes (-94.7%)**  
> **Restricciones duras:** **0 migraciones SQL** · **0 imports `next/*`** en módulos compartidos (`lib/*`, `hooks/*`, `components/pos/*`, `components/comandero/*`) · Finales de línea **LF (`\n`)** · Intactos `WP-UPD-01`, `WP-BOOT-FIX-02`, latencia LAN `:4545` (`<25 ms`) y drenaje inmediato de Outbox.

---

## FASE 1 — INVENTARIO FORENSE (`archivo:línea`) DE DISPARADORES HACIA CLOUD (`/api/*`)

> **Nota arquitectónica sobre `hooks/pos/*`:** En el árbol actual del repositorio no existe un archivo separado `hooks/pos/usePosSyncAndOutbox.ts`; toda la lógica de sincronización, polling `live`/`full`, reconexión y drenaje Outbox vive directamente dentro de `components/pos/PosAppShell.tsx` (líneas `1145–2615` y `3096–3104`) apoyada en el motor puro `lib/posOutboxSyncEngine.ts`. Los hooks en `hooks/pos/` son `usePosShiftAndHardware.ts`, `usePosOrderMutations.ts`, `useMenuDelDiaFlow.ts` y `usePosKeyboardNavigation.ts`.

### 1.1 Modelo Operativo Base para el Cálculo Mensual (Pareto 80/20)
- **Topología típica auditada:** `1` Caja Principal Desktop + `1` Caja Auxiliar Desktop + `1` Comandera PC + `2` Comanderas Android APK + sesiones puntuales Web Admin / KDS `/cocina` / `/chat-bot`.
- **Ventana operativa:** `14 h/día × 30 días = 420 h/mes` de operación activa + `10 h/noche × 30 días = 300 h/mes` cuando equipos quedan encendidos en `ElianaBrandStandbyScreen`, `ElianaLoginSurface`, `PosOpenShiftGate` o `ComanderoPinScreen`.
- **Multiplicador oculto de Middleware + CORS Preflight (`middleware.ts:81-93, 303`):** Desde `tauri.localhost` y `capacitor://localhost`, las peticiones cross-origin envían headers custom (`Authorization`, `X-Eliana-Device-Id`, `Content-Type`). Al no emitirse `Access-Control-Max-Age`, Chromium WebView2 / Android WebView caduca el caché preflight cada **5 segundos**, disparando `OPTIONS /api/*` adicionales en todo intervalo `> 5s`.

### 1.2 Tabla Forense Completa Ordenada por Impacto Mensual (Pareto 80/20)

| # | `archivo:línea` | Endpoint Cloud Exacto | Frecuencia Actual | Terminales donde dispara | ¿Corre en Standby / Login / `hidden` / Sin turno / Sin cambios? | Invocaciones / mes Estimadas | % Pareto |
| :- | :--- | :--- | :--- | :--- | :--- | --: | --: |
| **1** | `components/pos/PosAppShell.tsx:1585` (`fetchPosState('live')` en `:1246`) | `GET /api/pos?fecha=...&caja=...&scope=live&device_id=...&claim_print=1` | **`3.5 s`** (Principal Online) · **`6.0 s`** (Secundaria / Comandera PC si `:4545` no responde) · **`12.0 s`** (`lanConnected && isOnline`) | Caja Principal (siempre) · Caja Auxiliar y Comandera PC (cuando `:4545` cae o Principal se apaga) · Web `/pos` y `/comandero` | **SÍ a todo:** corre antes de los early-returns de `PosOpenShiftGate` (`!sesionActiva` `:5249`), `ElianaBrandStandbyScreen` (`:4910`), `PosWaiterPinGate` (`:4923`), `"TURNO ACTIVO DE OTRO USUARIO"` (`:5067`), `readOnlyDailyCloseView` (`:5181`), `document.hidden` y sin enviar `If-None-Match` (`100%` respuestas `200 OK` completas) | **~448,000** *(432K Principal 14h/d + ~16K residuales/secundarias)* | **68.0%** |
| **2** | `components/pos/PosAppShell.tsx:2610` → `hooks/pos/usePosShiftAndHardware.ts:556` | `GET /api/pos/cajas?device_id=...&ip=...` (+ `OPTIONS` preflight CORS cada `20s > 5s`) | **`20.0 s`** (`setInterval(sendBeat, 20000)`) | Caja Principal (y Web `/pos` con rol `PRINCIPAL`) | **SÍ a todo:** corre en `PosOpenShiftGate` (sin turno), `document.hidden`, ventana minimizada y aunque la IP DHCP no haya cambiado y `GET /api/pos` ya haya actualizado `ultima_conexion_at` hace `3.5s` | **~75,600** *(+ preflights CORS)* | **11.5%** |
| **3** | `pos-desktop/main.tsx:525` (`pollPrincipalKeepalive` en `:417`, `:452`, `:512`) | `GET /api/pos?...&scope=live` (+ condicional `GET /api/pos?scope=full` y `POST /api/pos` `CONFIRMAR_IMPRESION_REMOTA`) | **`15.0 s`** (`setInterval(..., 15000)`) | Caja Principal Desktop (fuera de vista activa POS) | **SÍ a todo:** diseñado específicamente para correr en **`ElianaBrandStandbyScreen`**, **`ElianaLoginSurface`** y **`ElianaDesktopHub`** las 24h (incluyendo `10h/noche` con `openShiftOwner === null` y `document.hidden`, sin `If-None-Match`) | **~72,000** *(300h/mes reposo/noche × 240 req/h)* | **10.9%** |
| **4** | `components/comandero/ComanderoMobileApp.tsx:408` → `lib/comanderoLanClient.ts:620` | `GET /api/pos/comandero-bridge?lite=1` y cada 15 ticks `GET /api/pos/comandero-bridge` (**full catálogo**) | **`2.5 s`** en Cloud / `RESTAURANT_OFFLINE` / `WAITING_ESTABLISHMENT_WIFI` · (`6.0 s` en LAN `:4545`) | Comandera Android APK (2 equipos) | **SÍ a todo:** cuando `:4545` falla 3 veces (`lanIsolatedUntilMs = 25s → 60s` en `comanderoLanClient.ts:346,374`) o al apagar Caja Principal de noche quedando la tablet encendida en `ComanderoPinScreen` / `ElianaBrandStandbyScreen` / `document.hidden`, **acelera a `2.5s` (`1,440 req/h`)** y descarga catálogo full cada `37.5s` (`pollCycleRef % 15 === 0`) | **~28,800** *(~20h/mes acumuladas fallback/post-cierre; sube a >400K si opera en 4G)* | **4.4%** |
| **5** | `components/pos/PosAppShell.tsx:2577, 2566, 2049, 2232, 2512` (`lanDrainTimer` + `reconnectTimer` → `syncBidirectionalWithCloud`) | `GET /api/health` (`bypassCircuit: true`) + `POST /api/pos` (`SYNC_OUTBOX_BATCH`) + **`GET /api/pos?scope=full` forzado post-drenaje** | **`1.5 s`** chequeo local LAN → push Cloud + pull `scope=full` · **`4.0 s`** `reconnectTimer` en caída o backoff | Caja Principal (`1.5s` + `4s`) · Caja Auxiliar y Comandera PC (`4s` en desconexión) | **SÍ:** 1) Cada mutación LAN de Comandera/Auxiliar drenada por Principal fuerza un `GET /api/pos?scope=full` (`18+ queries SQL`, `~120–180 KB` JSON + hash SHA-256 de operarios); 2) Ante `402`/`5xx`/`429`/corte ISP o 1 op en `WAITING_BACKOFF`, todas las terminales martillan `GET /api/health` cada **`4.0 s`** con `bypassCircuit: true` | **~18,500** *(~5,500 `scope=full` post-outbox + ~5,500 `SYNC_OUTBOX_BATCH` + ~7,500 `/api/health`)* | **2.8%** |
| **6** | `app/cocina/page.tsx:30` (`fetchKds` en `:18`, `handleMoveEstado` en `:53`) | `GET /api/pos/kds` y `POST /api/pos/kds` | **`2.0 s`** (`setInterval(..., 2000)`) | KDS Web (`/cocina`) | **SÍ a todo:** `1,800 req/h` directo a Cloud sin consultar `LanStore :4545`, sin `document.hidden`, sin `ETag` y sin circuit breaker | **~7,200** *(uso ocasional ~4h/mes; si se deja fijo 14h/d explota a **756,000/mes**)* | **1.1%** |
| **7** | `app/chat-bot/page.tsx:197` (`cargarConversaciones` `:124` + `cargarMensajesSilencioso` `:152`) | `GET /api/telegram/conversaciones?t=...` + `GET /api/telegram/conversaciones/[chatId]?t=...` | **`3.5 s`** (`2 GET` en cascada = `2,057 req/h`) | Web Admin / Suite (`/chat-bot`) | **SÍ a todo:** corre en pestañas en segundo plano (`document.hidden`) y vuelve a descargar todos los mensajes del chat activo cada `3.5s` aunque `ultimo_mensaje_at` no haya cambiado | **~4,100** *(~2h/mes abierto; si queda minimizado 8h/d sube a **493,700/mes**)* | **0.6%** |
| **8** | `components/pos/PosAppShell.tsx:3098` (`scheduleDebouncedLiveSync`) y `ComanderoMobileApp.tsx:884` (`scheduleQuickLanSync`) | `GET /api/pos?...&scope=live` / `GET /api/pos/comandero-bridge?lite=1` | **`0.35 s` post-mutación** (debounce) | Caja Principal · Comandera Android (en modo Cloud) | **Sin cambios reales:** dispara un `GET` completo `350ms` después de que `POST /api/pos` o `POST /api/pos/comandero-bridge` ya devolvió la orden actualizada | **~1,800** | **0.3%** |
| **9** | `components/pos/PosAppShell.tsx:1617` (`warmTimer`) | `GET /api/pos?...&scope=full` | **`900 s`** (`15 min`) | Caja Principal, Web `/pos` (cuando `!lanConnected && isOnline`) | **SÍ:** corre en `PosOpenShiftGate`, `document.hidden` y descarga los `18+` queries de `scope=full` aunque `catalogVersion` (`cv1:...`) sea idéntico | **~1,120** | **0.2%** |
| **10** | `pos-desktop/main.tsx:378, 353, 356, 377` y `ComanderoMobileApp.tsx:550, 519, 538, 548` | `GET /api/pos/version` (+ `GET /api/empresa` en mount `:505` / `PosAppShell.tsx:898` / `LoginForm.tsx:19` / `app/page.tsx:328`) | **`1800 s`** (`30 min`) + arranque + retries `6s`/`20s` + evento `'online'` | Todas las terminales Desktop y Android APK | **SÍ:** `setInterval` de `30 min` sigue corriendo 24/7 en Standby y `document.hidden`; `ComanderoMobileApp` y `CAJA_AUXILIAR` piden `/api/empresa` a Cloud aun teniendo `LanStore :4545` | **~780** | **0.1%** |
| **11** | `components/desktop/DesktopCloseGuard.tsx:116` + `app/page.tsx:347, 363` + `context/AuthContext.tsx:64` | `GET /api/pos?...&scope=live`, `GET /api/pos/cajas`, `GET /api/auth/me` | **`30.0 s`** (`DesktopCloseGuard` en Tauri fuera de `/pos`) + mount | Web / Tauri Suite | **SÍ:** `DesktopCloseGuard` consulta Cloud `/api/pos?scope=live` cada `30s` en vez de `127.0.0.1:4545/lan/state` y no pausa en `document.hidden` | **~420** | **0.06%** |
| **12** | `components/pos/PosAppShell.tsx:1606-1607` y `app/costeo-diario/page.tsx:1797-1798` + `usePosOrderMutations.ts:2746` | `GET /api/pos?scope=live`, `GET /api/catalogo?t=...`, `POST /api/pos` (`BLOQUEAR_ORDEN_COBRO`) | Eventos `focus` + `visibilitychange` (sin cooldown) · `30.0 s` mientras `F12` está abierto | Caja Principal, Web `/pos`, Web `/costeo-diario` | **Sin cambios reales:** cada `Alt+Tab` o clic en ventana dispara `visibilitychange` + `focus` seguidos sin ventana mínima de enfriamiento | **~280** | **0.04%** |
| — | `components/pos/PosMonitoringDashboard.tsx:124` *(huérfano retirado de UI en `WP-CAT-04`)* | `GET /api/admin-pos/monitoreo` + `GET /api/health` | `15.0 s` *(inactivo: componente no montado en `app/admin-pos/page.tsx`)* | Ninguna actualmente | No montado, pero permanece en código fuente con `setInterval` de `15s` sin guarda de visibilidad | **0** *(riesgo latente si se reimporta)* | **0.0%** |
| | **TOTAL AUDITADO BASELINE** | | | | | **~658,600 / mes** | **100%** |

---

## FASE 2 — AUDITORÍA DE SEPARACIÓN ESTRICTA: LAN `:4545` (GRATIS) VS. CLOUD `/api/*` (DE PAGO)

### 2.1 Fuga 1: Terminales Secundarias pegando a Cloud cuando LAN `:4545` está vivo (o en reinicios de Principal)
1. **Caja Auxiliar y Comandera PC (`PosAppShell.tsx:1226-1245` y `1580-1597`):**
   - Cuando `usesPrimaryLanBusFirst === true` y `lanHostReachableRef.current === true`, `fetchPosState('live')` cortocircuita correctamente hacia `lanGetState(cur.effectiveLanHost, ...)` ($0 Cloud).
   - **Dónde está la fuga real:**
     - **Arranque antes del primer `probeInitialLan` (`PosAppShell.tsx:1510` vs `1536`):** El `useEffect` de `initialFetchCajaRef` (`:1510`) dispara `fetchPosState('full', { force: true })` en el primer render cuando `lanHostReachableRef.current` **todavía es `false`** (porque `probeInitialLan` en `:1533` es asíncrono). Resultado: **toda Caja Auxiliar y Comandera PC descarga `GET /api/pos?scope=full` desde Cloud en cada arranque/reload** aunque `:4545` esté vivo a `<2ms`!
     - **Montaje de `/api/empresa` y `/api/pos/cajas` (`PosAppShell.tsx:898`, `usePosShiftAndHardware.ts:695`, `pos-desktop/main.tsx:235`):** Se disparan directo a Cloud en Caja Auxiliar y Comandera PC aun cuando `LanStore :4545` ya posee `empresaConfig` y `cajasCatalogo`.
     - **Apagado nocturno de Caja Principal:** Si Caja Principal se apaga al cerrar el turno pero una Comandera PC o Caja Auxiliar queda encendida en `PosWaiterPinGate` / `PosOpenShiftGate`, `lanHostReachableRef.current` pasa a `false` y el terminal secundario **cae a `GET /api/pos?scope=live` en Cloud cada `6.0 segundos` durante toda la noche** (`600 req/h`).
2. **Comanderas Android APK (`lib/comanderoLanClient.ts:344-380, 578-660` y `ComanderoMobileApp.tsx:408`):**
   - En operación Wi-Fi sana, `fetchComanderoStateSmart` golpea `:4545/lan/state` y retorna antes de tocar Cloud.
   - **Dónde está la fuga real:**
     - Apenas ocurren `3` timeouts rápidos de Wi-Fi (`1500ms` en `:587`), `isolateLanAfterConfirmedCloudFallback()` (`:355`) **bloquea el uso de LAN durante `25 segundos`** (y si la sonda única `maybeTriggerSilentLanRecoveryProbe` falla en `:374`, **castiga LAN por `60 segundos` más**), desviando todo el polling a Cloud `GET /api/pos/comandero-bridge` a **`2.5 segundos`** (`1,440 req/h`).
     - Al apagarse Caja Principal tras el cierre, `fetchComanderoStateSmart` recibe `turnoCajaAbierto: false, cajaPrincipalOnline: false` → `transport: 'RESTAURANT_OFFLINE'` (`:652`), pero `ComanderoMobileApp.tsx:410` evalúa `transportMode === 'LAN_CONNECTED' ? 6000 : 2500` y **se queda martillando Cloud cada `2.5s` toda la noche** mientras muestra el overlay `"RESTAURANTE SIN INTERNET"`.
3. **KDS `/cocina` (`app/cocina/page.tsx:18, 30, 53`):**
   - No usa `LanStore :4545` en absoluto: hace `fetch('/api/pos/kds')` cada `2.0s` directo a Cloud aunque corra en la misma red local que Caja Principal.

### 2.2 Fuga 2: Polling Nocturno, Standby, Login, Sin Turno Abierto y Pestaña Oculta (`document.hidden`)
- **`PosAppShell.tsx` monta sus 5 intervalos (`1585`, `1617`, `2566`, `2577`, `2610`) en la parte superior del componente**, por encima de todos los bloqueos de interfaz (`PosWaiterPinGate` en `:4923`, `ElianaBrandStandbyScreen` en `:4910`, `"TURNO ACTIVO DE OTRO USUARIO"` en `:5067`, `readOnlyDailyCloseView` en `:5181` y `PosOpenShiftGate` `!sesionActiva` en `:5249`). Ninguno verifica `document.visibilityState === 'hidden'`, `standbyMode`, `!sesionActiva` ni `!activeWaiter`.
- **`pos-desktop/main.tsx:407-529` (`pollPrincipalKeepalive`):** Cuando el cajero cierra sesión hacia `ElianaBrandStandbyScreen` o `ElianaLoginSurface`, el POS desmonta `PosAppShell` pero activa `pollPrincipalKeepalive` cada **`15s` sin límite horario**, ejecutando `GET /api/pos?scope=live` toda la madrugada aunque `openShiftOwner === null` y `jornadaCerradaTotal === true`.
- **`ComanderoMobileApp.tsx:406-412` y `app/chat-bot/page.tsx:197`:** No escuchan `visibilitychange` ni Capacitor `appStateChange`; siguen disparando timers en `ElianaBrandStandbyScreen`, `ComanderoPinScreen` o con WebView/pestaña en segundo plano.

### 2.3 Fuga 3: Tormentas de Reintentos (`Retry Storms`) ante `402`, `429`, `5xx` o Caída de Red
1. **Bypass explícito del Circuit Breaker cada `4.0s` (`PosAppShell.tsx:2566` → `:2049`):**
   - `lib/posApiClient.ts:965` define `POS_CLOUD_CIRCUIT_COOLDOWN_MS = 15_000` (cooldown fijo, sin backoff exponencial).
   - Sin embargo, cuando Cloud falla (`402` cuota agotada, `502/503/504`, timeout) `isOnline` pasa a `false`, y `reconnectTimer` (`PosAppShell.tsx:2566`) ejecuta `syncBidirectionalWithCloud()` **cada `4.0 segundos`**, el cual invoca `posFetch('/api/health', { bypassCircuit: true })` (`:2049`) ignorando el circuito abierto y ejecutando `SELECT count(*) FROM pos_cajas` (`app/api/health/route.ts:44`) en **todas las terminales a la vez (`900 req/h × N terminales`)**. Justo cuando vuelve la cuota o el internet, esa ráfaga sincronizada quema invocaciones de inmediato.
2. **Bucle cada `4.0s` sobre operaciones en `WAITING_BACKOFF` (`PosAppShell.tsx:2568` + `2217`):**
   - Si `pendingLanCountRef.current > 0` contiene una operación que falló `5xx` y tiene `nextRetryAt = now + 300_000 ms` (`5 min`), `reconnectTimer` ve `pendingLanCountRef.current > 0`, dispara `GET /api/health` a Cloud cada `4s–5s` y lee SQLite LAN solo para abortar en `if (preparedOps.length === 0) break;`.
3. **HTTP `429 Too Many Requests` ausente en `isRetriableCloudOutageError` (`lib/posApiClient.ts:1066-1127`):**
   - `429` no está en `NON_RETRIABLE_HTTP_STATUSES` ni en la lista de códigos que abren el circuit breaker (`502, 503, 504, 520..524, 402, 500`), provocando que un rate-limit de Vercel/Supabase no active enfriamiento progresivo.

### 2.4 Fuga 4: Polling "Ciego" de Payloads Grandes (`5.27 GB/mes` y `>4h` Fluid CPU)
1. **ETag implementado en servidor pero ignorado en todos los clientes (`app/api/pos/route.ts:986-995` vs `PosAppShell.tsx:1246` / `pos-desktop/main.tsx:418`):**
   - `GET /api/pos?scope=live` ya calcula un `ETag` SHA-1 de 16 caracteres y devuelve `304 Not Modified` si recibe `If-None-Match`.
   - **Ningún cliente envía `If-None-Match`** (y además `pos-desktop/main.tsx:419` fuerza `cache: 'no-store'`). Por ello, aunque el restaurante pase 10 minutos sin tocar una mesa, cada `3.5s` Vercel serializa y transfiere `15 KB – 35 KB` con todas las mesas, todas las órdenes abiertas y **todas las órdenes facturadas del día con sus `items` y `pagos_detalle`**.
2. **Tormenta oculta de `GET /api/pos?scope=full` tras cada mutación LAN (`PosAppShell.tsx:2512`):**
   - Cada vez que un mesero en Comandera (Android o PC) o un cajero en Caja Auxiliar agrega un producto o comanda por LAN `:4545`, `lanDrainTimer` (`1.5s`) en Caja Principal drena la operación vía `SYNC_OUTBOX_BATCH` y, al quedar la cola en `0` (`afterAckOpsLength === 0`), **ejecuta incondicionalmente `await fetchPosStateRef.current?.('full', { force: true })`**.
   - Cada `scope=full` (`app/api/pos/route.ts:439-576`) dispara **18+ consultas SQL a Supabase** (incluyendo `1,000` movimientos de crédito, `200` de inventario, catálogo completo de insumos, jerarquía contable y clientes) y recalcula en CPU de Vercel los hashes SHA-256 de PIN y contraseña de todos los operarios (`hashWaiterPin` / `hashOperarioPassword`), transfiriendo **`100 KB – 220 KB`** por cada acción drenada.
3. **Descarga forzada de catálogo completo cada 15 ciclos en Android (`ComanderoMobileApp.tsx:314`) y cada 15 min en Desktop (`PosAppShell.tsx:1617`):**
   - `const useLite = !forceFull && hasCatalogRef.current && pollCycleRef.current % 15 !== 0;` fuerza `lite=false` cada `15` ticks (`37.5s` en Cloud / `90s` en LAN) aunque `catalogVersion` (`cv1:...`) sea exactamente el mismo.
4. **Trabajo SQL redundante en cada `GET /api/pos?scope=live` (`app/api/pos/route.ts:255, 623, 865, 879`):**
   - En cada tick de `3.5s`: 1) ejecuta `UPDATE pos_cajas SET ultima_conexion_at = now()` sin throttling; 2) si `!sesionActiva`, consulta `libro_caja_sesiones` buscando `orphanCandidates`; 3) aunque `rpc_pos_snapshot_delta` ya devolvió `impresiones_pendientes: []` (`:295`), vuelve a invocar `rpc_reclamar_impresiones_pendientes` (`:867`); 4) ejecuta `SELECT *, items:crm_pedido_items(*) FROM crm_pedidos` sin caché corto.

### 2.5 Fuga 5: Concurrencia Duplicada entre Hooks y Componentes
1. **`PosAppShell.tsx:1585` (`GET /api/pos?scope=live` cada `3.5s`) + `PosAppShell.tsx:2610` (`GET /api/pos/cajas` cada `20s`):** Ambos actualizan `pos_cajas.ultima_conexion_at` y ambos traen `cajasCatalogo` para la misma terminal.
2. **Doble evento `visibilitychange` + `focus` (`PosAppShell.tsx:1606-1607` y `app/costeo-diario/page.tsx:1797-1798`):** Al volver a la ventana se disparan ambos listeners sin cooldown (`minCooldownMs`), provocando fetches repetidos en ráfagas de cambio de ventana.
3. **Mutación `POST` seguida de `GET` redundante a los `350ms` (`scheduleDebouncedLiveSync` en `PosAppShell.tsx:3098` y `scheduleQuickLanSync` en `ComanderoMobileApp.tsx:884`):** El `POST` ya retorna la orden canónica conciliada por `intentStore`, pero a los `350ms` se lanza un `GET` adicional a Cloud.
4. **Cascada doble en `/chat-bot` (`app/chat-bot/page.tsx:197` → `:124` + `:152`):** Dos `GET` encadenados cada `3.5s` sin comparar `ultimo_mensaje_at`.

---

## FASE 3 — DISEÑO DEL PLAN ATÓMICO DE IMPLEMENTACIÓN (`WP-CLOUD-OPT-01..02`)

### 3.1 Tabla de Impacto Proyectado: Antes vs. Después

| Fuente / Métrica | Antes (Actual / mes) | Después (Con `WP-CLOUD-OPT-01..02` / mes) | Reducción | Mecanismo Técnico Aplicado |
| :--- | --: | --: | --: | :--- |
| `PosAppShell` polling `scope=live` (Principal + Secundarias) | ~448,000 inv | **~24,500 inv** | **-94.5%** | `30s` en Principal con turno abierto + `ETag 304` (`0 KB` sin cambios); `180s` sin turno; `0` en Standby/`hidden` sin turno; `0` Cloud en Secundarias/Comandera PC con `:4545` vivo (probe LAN antes de `scope=full`) |
| `PosAppShell` `ipTimer` (`GET /api/pos/cajas` cada `20s`) | ~75,600 inv | **~120 inv** | **-99.8%** | Eliminado `setInterval` Cloud de `20s`; chequeo local de IP DHCP cada `60s` que solo llama `/api/pos/cajas` si `newIp !== ipLocal` o en arranque |
| `pos-desktop/main.tsx` `pollPrincipalKeepalive` (`15s` en Login/Standby/Hub) | ~72,000 inv | **~1,800 inv** | **-97.5%** | Pausado (`0`) en `isStandby` / `document.hidden` cuando `openShiftOwner === null`; `60s` + `ETag 304` en Hub cuando hay turno abierto |
| `ComanderoMobileApp` (`comandero-bridge` `2.5s` + `% 15` full) | ~28,800 inv | **~3,200 inv** | **-88.9%** | Eliminado `% 15` full ciego (solo por `catalogVersion`); `12s` + `ETag 304` con mesero activo en Cloud; `45s` en PinScreen; backoff `30s–120s` en `RESTAURANT_OFFLINE`; `0` en Standby/`hidden` |
| Outbox Sync + `/api/health` + `scope=full` post-drenaje | ~18,500 inv | **~9,800 inv** | **-47.0% inv** / **-96% bytes** | Se mantienen intactos los `POST SYNC_OUTBOX_BATCH` inmediatos, pero se elimina el `GET scope=full` tras cada drenaje LAN y se aplica backoff exponencial (`15s..300s`) a `/api/health` respetando `WAITING_BACKOFF` |
| KDS `/cocina`, `/chat-bot`, `warmTimer`, `DesktopCloseGuard`, `version`, `focus` | ~15,700 inv | **~2,880 inv** | **-81.7%** | KDS LAN-First `:4545` (fallback Cloud `10s` + `ETag` + pausa `hidden`); `/chat-bot` `15s` + pausa `hidden` + filtro `ultimo_mensaje_at`; eliminado `warmTimer` `15m`; `Access-Control-Max-Age: 86400` |
| **TOTAL FUNCTION INVOCATIONS / MES** | **~658,600** | **~42,300** *(meta: < 80K–100K)* | **-93.6%** | **Cumple holgadamente meta de reducción >80%–90%** |
| **FLUID ACTIVE CPU / MES** | **> 4.20 h** | **~0.35 h** *(meta: < 1.0 h)* | **-91.7%** | Fin de `30K/mes` `scope=full` con `18` queries + SHA-256 operarios, throttle `60s` en `UPDATE pos_cajas`, cortocircuito `rpc_reclamar_impresiones_pendientes` cuando `impresionesRpc` está vacío y `304` temprano |
| **FAST ORIGIN TRANSFER / MES** | **~5.27 GB** | **~0.28 GB** | **-94.7%** | `If-None-Match` → `304 Not Modified` (`0 bytes` body) en `/api/pos`, `/api/pos/comandero-bridge` y `/api/pos/kds` + catálogos estrictamente gobernados por `catalogVersion` (`cv1:`) |

---

### 3.2 Invariantes Críticos Innegociables (Cero Degradación)
1. **Velocidad LAN `:4545` intacta (`< 25 ms`, costo Cloud `$0`):** Los bucles de long-polling local `lanWaitChange` (`PosAppShell.tsx:1549`) y `waitComanderoLanChange` (`ComanderoMobileApp.tsx:425`) **NO se desaceleran ni se tocan en su latencia**; todo tráfico HTTP hacia `127.0.0.1:4545` o `192.168.x.x:4545` es gratuito en la red local del restaurante.
2. **Drenaje inmediato de mutaciones y Outbox (`0 ms` de espera al polling):** Ninguna mutación (`FACTURAR_ORDEN`, `FACTURAR_SUBCUENTA_ORDEN`, `ABRIR_O_AGREGAR_ORDEN`, `ENVIAR_COMANDA`, `MOVIMIENTO_EFECTIVO_CAJA`, `REGISTRAR_ABONO_CREDITO`, `CIERRE_PARCIAL_TURNO`, `CIERRE_TOTAL_CAJA`) espera al polling periódico. Las mutaciones directas en Caja Principal siguen haciendo `POST /api/pos` al instante, y las mutaciones recibidas por `LanStore :4545` desde Comanderas/Caja Auxiliar siguen drenándose cada `1.5s` (`lanDrainTimer` local `:4545/lan/pending` → `POST /api/pos SYNC_OUTBOX_BATCH` inmediato cuando `ops.length > 0`).
3. **Compatibilidad total de contrato en `mesasEnriquecidas`:** **PROHIBIDO** eliminar `mesa.orden_activa` dentro de `GET /api/pos`, ya que `PosAppShell.tsx:7566-7687`, `PosTableTransferModal.tsx:276` y `hooks/pos/usePosOrderMutations.ts:480` leen `m.orden_activa` directamente. La reducción de transferencia se logra con `HTTP 304 Not Modified` (`If-None-Match`), no mutilando propiedades usadas por la UI.
4. **Intactos `WP-UPD-01` y `WP-BOOT-FIX-02`:**
   - En `pos-desktop/main.tsx` se conservan intactos `bootHardWatchdog` (`2800ms`), `DesktopRootErrorBoundary`, `await getDesktopAppVersion()` previo a `checkUpdates()` en el arranque, los reintentos iniciales a `6s`/`20s`, el listener `'online'` (con cooldown anti-ráfaga) y la propagación de `<PosUpdateActionButton />` a todas las pantallas.
   - En `ComanderoMobileApp.tsx` se conserva el chequeo inicial de `checkApkVersion`, su retry de `6s` y la etiqueta `Actualizar v{version}`.
5. **Restricciones de repositorio:** **0 migraciones SQL**, **0 imports `next/*`** en módulos compartidos (`lib/*`, `hooks/*`, `components/pos/*`, `components/comandero/*`, `pos-desktop/*`) y finales de línea **LF (`\n`)** en todo archivo creado o modificado.

---

### 3.3 Paquete Atómico 1 — `WP-CLOUD-OPT-01`: Motor Puro de Gobernanza Cloud, ETag `304`, Backoff Exponencial y Caché CORS

- **Objetivo:** Construir el motor puro de política de polling/backoff (`lib/posCloudPollingPolicy.ts`), habilitar soporte cliente/CORS de `ETag` (`If-None-Match` → `304 Not Modified`) y `Access-Control-Max-Age: 86400`, añadir `429` + backoff exponencial al circuit breaker de `lib/posApiClient.ts` y blindar el transporte LAN-First en `lib/comanderoLanClient.ts`.
- **Archivos exactos a tocar (5 archivos):**
  1. `[NUEVO] lib/posCloudPollingPolicy.ts` *(puro TypeScript, 0 imports React / `next/*`)*
  2. `[MODIFICAR] lib/posApiClient.ts`
  3. `[MODIFICAR] lib/comanderoLanClient.ts`
  4. `[MODIFICAR] middleware.ts`
  5. `[MODIFICAR] app/api/health/route.ts`

- **Cambios precisos por archivo:**
  1. **`lib/posCloudPollingPolicy.ts` `[NUEVO]`:**
     - Exportar constantes canónicas y funciones puras determinísticas (100% testeables en Vitest):
       - `resolvePosCloudPollIntervalMs(input: { isLanHostedWeb: boolean; usesPrimaryLanBusFirst: boolean; lanHostReachable: boolean; rolTerminal: 'PRINCIPAL' | 'SECUNDARIA' | 'COMANDERO'; hasOpenShift: boolean; isStandby: boolean; isWaiterPinGate: boolean; documentHidden: boolean; isOnline: boolean }): number | null`:
         - Retorna `null` (sin timer Cloud) si `isLanHostedWeb === true` o `(usesPrimaryLanBusFirst && lanHostReachable)`.
         - Si `rolTerminal === 'PRINCIPAL'`:
           - Si `(isStandby || documentHidden) && !hasOpenShift`: retorna `null` (`0` invocaciones nocturnas/descanso sin turno).
           - Si `documentHidden && hasOpenShift`: retorna `180_000` (`3 min`, respaldo mínimo para `claim_print=1`).
           - Si `!hasOpenShift || isStandby`: retorna `180_000` (`3 min`).
           - Si `hasOpenShift` activo y visible: retorna `30_000` (`30 s`).
         - Si `rolTerminal !== 'PRINCIPAL'` (fallback solo cuando `:4545` NO responde):
           - Si `isStandby || documentHidden`: retorna `null`.
           - Si `isWaiterPinGate || !hasOpenShift`: retorna `180_000` (`3 min`).
           - Activo en fallback Cloud sin LAN: retorna `20_000` (`20 s`).
       - `resolvePrincipalKeepaliveIntervalMs(input: { isPrincipal: boolean; isActivePosView: boolean; isStandby: boolean; documentHidden: boolean; hasOpenShiftOwner: boolean }): number | null`:
         - Retorna `null` si `!isPrincipal || isActivePosView`.
         - Retorna `null` si `(isStandby || documentHidden) && !hasOpenShiftOwner`.
         - Retorna `60_000` (`60 s`) cuando `hasOpenShiftOwner === true` (ej. cajero/admin en Hub o Login con turno abierto) y `180_000` (`3 min`) en Login/Hub visible sin turno abierto.
       - `resolveComanderoPollIntervalMs(input: { transportMode: 'LAN_CONNECTED' | 'CLOUD_CONNECTED' | 'RESTAURANT_OFFLINE' | 'WAITING_ESTABLISHMENT_WIFI'; hasActiveWaiter: boolean; isStandby: boolean; documentHidden: boolean; consecutiveMisses: number }): number | null`:
         - Si `isStandby || documentHidden`: retorna `null` (al volver a visible/wake dispara 1 sync inmediato).
         - Si `transportMode === 'LAN_CONNECTED'`: retorna `25_000` (`25 s`, respaldo local `$0` sobre `waitComanderoLanChange` `<25ms`).
         - Si `transportMode === 'CLOUD_CONNECTED'`: retorna `hasActiveWaiter ? 12_000 : 45_000`.
         - Si `transportMode === 'RESTAURANT_OFFLINE' || transportMode === 'WAITING_ESTABLISHMENT_WIFI'`: backoff progresivo `Math.min(120_000, 15_000 * Math.pow(2, Math.min(3, consecutiveMisses)))` (`15s → 30s → 60s → 120s`).
       - `computeCloudRetryBackoffMs(failureCount: number, baseMs = 15_000, maxMs = 300_000): number`:
         - Backoff exponencial determinístico (`15s → 30s → 60s → 120s → 300s`).
       - `getEarliestOutboxReadyAtMs(ops: ReadonlyArray<Record<string, unknown>>, retryMap: ReadonlyMap<string, { count: number; nextRetryAt: number }>): number | null`:
         - Devuelve el menor `nextRetryAt` si **todas** las ops pendientes están bloqueadas por backoff, o `0` si existe al menos 1 op lista para enviarse ya; `null` si `ops.length === 0`.
       - `shouldRunFocusRefresh(lastFetchAtMs: number, nowMs: number, minCooldownMs = 15_000): boolean`:
         - Retorna `nowMs - lastFetchAtMs >= minCooldownMs`.

  2. **`lib/posApiClient.ts` `[MODIFICAR]`:**
     - En `isRetriableCloudOutageError` (`:1066`): incluir `httpStatus === 429` como error retriable que abre el circuit breaker.
     - En `getPosCloudCircuitState` / `recordPosCloudFailure` (`:991-1055`): reemplazar el cooldown fijo `POS_CLOUD_CIRCUIT_COOLDOWN_MS = 15_000` por cooldown dinámico exponencial usando `computeCloudRetryBackoffMs(posCloudCircuitState.failureCount)` (`15s` en 1er fallo, hasta `300s` en caídas prolongadas/`402`), manteniendo intacto `resetPosCloudCircuit()` en `probePosCloudHealthAndResetCircuit()` (botón manual `"Probar conexión"`).
     - En `posFetch` (`:1328`): añadir soporte opcional `useEtagCache?: boolean` para `GET`:
       - Mantener un `Map<string, { etag: string; bodyText: string; contentType: string }>` acotado (máx. `32` entradas LRU) indexado por URL completa.
       - Si `method === 'GET' && init.useEtagCache`, adjuntar `If-None-Match: cached.etag`.
       - Si la respuesta es `304`, registrar `recordPosCloudSuccess()` y retornar un `new Response(cached.bodyText, { status: 200, headers: { 'Content-Type': cached.contentType, 'X-Eliana-From-Etag-304': '1' } })` (así el caller puede detectar `res.headers.get('X-Eliana-From-Etag-304') === '1'` para **saltar `applyPosPayload` / re-renders** sin romper ningún `res.ok` ni `parseJsonSafe` existente, y en `invokeDesktopHttpProxy` de Rust si devuelve `304` funciona idéntico). Si la respuesta es `200` y trae header `ETag`, actualizar el `Map`. Exportar `clearPosEtagCache()` para tests/logout.

  3. **`lib/comanderoLanClient.ts` `[MODIFICAR]`:**
     - En `fetchComanderoStateSmart` (`:551-670`):
       - Guardar en memoria `lastCloudBridgeEtag` y `lastCloudBridgeState` por `boundCajaId` cuando `options?.lite === true`. Enviar `If-None-Match` hacia `${cloudBase}/api/pos/comandero-bridge?lite=1`; si responde `304`, retornar inmediatamente `{ ok: true, transport: ..., state: lastCloudBridgeState, unchanged: true, isLite: true }` con `0 bytes` descargados.
       - Reducir la ventana máxima de penalización en `maybeTriggerSilentLanRecoveryProbe` (`:374`) de `60_000 ms` a `20_000 ms` para que las comanderas regresen rápido a LAN `:4545` tras un reinicio de Caja Principal.

  4. **`middleware.ts` `[MODIFICAR]`:**
     - En `applyCorsHeaders` (`:81-93`): añadir `If-None-Match` a `Access-Control-Allow-Headers`, agregar `Access-Control-Expose-Headers: ETag, X-Eliana-From-Etag-304` y **`Access-Control-Max-Age: 86400`** (elimina los `OPTIONS` preflight cada `>5s` en Desktop Tauri y Android Capacitor).
     - En `verifyDeviceTokenInMiddleware` (`:96-123`): agregar caché en memoria de módulo (`Map<string, number>`, TTL `60_000 ms`, máx. `64` entradas) para `deviceId:hashHex` válidos, evitando un roundtrip HTTP a PostgREST en cada invocación autenticada con `eliana_dt_*`.

  5. **`app/api/health/route.ts` `[MODIFICAR]`:**
     - En `buildCorsHeaders` (`:11-24`): añadir `If-None-Match`, `Access-Control-Max-Age: 86400` y `Access-Control-Expose-Headers: ETag`.
     - En `GET` (`:44`): cambiar `.select('id', { count: 'exact', head: true })` por `.select('id').limit(1)` con caché de salud en memoria de `10_000 ms` (evita full-count en Postgres durante reconexiones simultáneas de varias terminales).

- **Riesgos de regresión:**
  - Si `X-Eliana-From-Etag-304` devolviera cuerpo vacío y un consumidor llamara `res.json()`, fallaría: al hidratar `new Response(cached.bodyText, { status: 200, headers: { 'X-Eliana-From-Etag-304': '1' } })` es 100% retrocompatible con todos los callers existentes y a la vez permite cortocircuitar `applyPosPayload` en `PosAppShell` cuando el header vale `'1'`.
- **3 pasos de verificación (`WP-CLOUD-OPT-01`):**
  1. `npx tsc --noEmit` (0 errores TypeScript; verificar `0` imports `next/*` en `lib/posCloudPollingPolicy.ts`, `lib/posApiClient.ts` y `lib/comanderoLanClient.ts`).
  2. `npx vitest run tests/posEndToEndEcosystemParity.test.ts` (paridad intacta).
  3. Verificar con `Select-String` o test unitario que `posFetch` envía `If-None-Match`, maneja `304` sin error JSON y que `isRetriableCloudOutageError(null, 429)` retorna `true`.

---

### 3.4 Paquete Atómico 2 — `WP-CLOUD-OPT-02`: Poda Quirúrgica de Intervalos, Fin de `scope=full` Post-Outbox, KDS LAN-First y Suite de Regresión

- **Objetivo:** Conectar `lib/posCloudPollingPolicy.ts` en Desktop POS, Launcher Tauri, Comandera Android, KDS `/cocina` y vistas Web para cortar más del `90%` de las invocaciones y transferencia Cloud sin degradar LAN `:4545` ni el Outbox, cerrando con suite de tests de regresión.
- **Archivos exactos a tocar (10 archivos):**
  1. `[MODIFICAR] components/pos/PosAppShell.tsx`
  2. `[MODIFICAR] pos-desktop/main.tsx`
  3. `[MODIFICAR] components/comandero/ComanderoMobileApp.tsx`
  4. `[MODIFICAR] app/api/pos/route.ts`
  5. `[MODIFICAR] app/api/pos/comandero-bridge/route.ts`
  6. `[MODIFICAR] app/cocina/page.tsx`
  7. `[MODIFICAR] app/api/pos/kds/route.ts`
  8. `[MODIFICAR] components/desktop/DesktopCloseGuard.tsx`
  9. `[MODIFICAR] app/chat-bot/page.tsx` y `app/costeo-diario/page.tsx`
  10. `[NUEVO] tests/posCloudPollingPolicy.test.ts`

- **Cambios precisos por archivo:**
  1. **`components/pos/PosAppShell.tsx` `[MODIFICAR]`:**
     - **Probe LAN antes de `scope=full` en terminales secundarias (`:1509-1513`):** En `CAJA_AUXILIAR` y `COMANDERO_PC` (`usesPrimaryLanBusFirst === true`), probar primero `lanGetState(effectiveLanHost, cajaNombre)` (`timeout <= 1500ms`); si `:4545` responde con productos/estado, marcar `lanHostReachable = true`, aplicar el snapshot LAN y **omitir el `GET /api/pos?scope=full` inicial a Cloud**.
     - **Hidratación `/api/empresa` sin Cloud innecesario (`:896-910`):** Si `usesPrimaryLanBusFirst && empresaConfigRef.current` ya tiene configuración cacheada, no golpear `GET /api/empresa` en Cloud al montar terminal secundaria.
     - **Uso de `useEtagCache: true` en `fetchPosState('live')` (`:1246`):** Pasar `useEtagCache: scope === 'live'` a `posFetch`. Si `res.headers.get('X-Eliana-From-Etag-304') === '1'`, actualizar únicamente `lastCloudOkAtRef.current = Date.now()`, `setIsOnline(true)`, `setLoading(false)` y **retornar sin re-ejecutar `applyPosPayload` ni `lanSyncSnapshot`**.
     - **Gobernanza del intervalo principal (`:1579-1598`):** Reemplazar el cálculo fijo `3500 / 6000 / 12000` por `resolvePosCloudPollIntervalMs(...)` evaluando `sesionActiva?.estado === 'ABIERTA'`, `standbyMode`, `isComanderoMode && !activeWaiter` (`PosWaiterPinGate`) y `document.visibilityState === 'hidden'`. Cuando `usesPrimaryLanBusFirst && lanHostReachable`, el timer Cloud queda desactivado (`null`) porque `lanWaitChange` (`<25ms`) ya sincroniza en vivo (mantener solo un refresco local `lanGetState` cada `45s` de seguridad, `$0` Cloud).
     - **Cooldown en `focus` / `visibilitychange` (`:1601-1613`):** Aplicar `shouldRunFocusRefresh(lastCloudOkAtRef.current, Date.now(), 15_000)` para evitar doble fetch en `Alt+Tab` y despertar inmediatamente cuando el usuario vuelve a la ventana tras estar `hidden`.
     - **Eliminar `warmTimer` de `15 min` (`:1615-1622`):** Retirar el `setInterval` ciego de `fetchPosState('full')` cada `15 min`; la firma determinística `catalogVersion` (`cv1:...` en `:1121-1131`) ya dispara `fetchPosState('full', { force: true })` apenas cambia cualquier producto, categoría, usuario, cliente o impresora (`WP-CAT-01`).
     - **Fin de `scope=full` incondicional tras cada drenaje Outbox (`:2505-2515`):** Al terminar `syncBidirectionalWithCloud` con `afterAckOpsLength === 0 && remainingLocalLength === 0`, si `productos.length > 0` (catálogos ya cargados) y las operaciones drenadas no fueron de catálogo maestro (`CREAR_CLIENTE_POS`, `ACTUALIZAR_CLIENTE_POS`, `ELIMINAR_CLIENTE_POS`, `CREAR_INSUMO_RAPIDO_POS`), ejecutar **`fetchPosStateRef.current?.('live')`** en lugar de `fetchPosStateRef.current?.('full', { force: true })` (si `catalogVersion` cambió, `applyPosPayload` disparará `scope=full` automáticamente).
     - **Fin de Retry Storm en `reconnectTimer` (`:2566-2575`):**
       - Reemplazar el `setInterval(..., 4000)` fijo por un `setTimeout` adaptativo gobernado por `computeCloudRetryBackoffMs(getPosCloudCircuitState().failureCount)` (`15s → 30s → 60s → 120s → 300s`).
       - Antes de invocar `/api/health` en `syncBidirectionalWithCloud`, si `!opts?.forceNow`: 1) respetar `getPosCloudCircuitState().isOpen` (**quitar `bypassCircuit: true` en sondeos automáticos cuando `status === 'OPEN'`**; solo sondear en `HALF_OPEN` o `forceNow: true`); 2) si `isOnlineRef.current === true` y todas las ops pendientes están en backoff (`getEarliestOutboxReadyAtMs(...) > Date.now()`), salir sin llamar a `/api/health`.
     - **Reemplazar `ipTimer` Cloud de `20s` por detector local de cambio DHCP (`:2599-2611`):** Cada `60s` consultar localmente `getLocalIpAddress()` (IPC Rust `$0`); **solo invocar `refreshTerminalCajas(deviceId, effectiveIp)` hacia Cloud si `effectiveIp !== ipLocal`** (o una única vez en el bootstrap inicial).
     - **Poda de `scheduleDebouncedLiveSync` (`:3096-3104`):** Si `usesPrimaryLanBusFirst && lanHostReachable`, o si hace `< 2000ms` una mutación Cloud exitosa ya reconcilió la orden y no hay cambio de `sesionActiva`, evitar disparar un `GET /api/pos?scope=live` extra a los `350ms`.

  2. **`pos-desktop/main.tsx` `[MODIFICAR]`:**
     - En `pollPrincipalKeepalive` (`:407-529`):
       - Escuchar `visibilitychange` para rastrear `documentHidden`.
       - Calcular el intervalo con `resolvePrincipalKeepaliveIntervalMs({ isPrincipal: true, isActivePosView: Boolean(session && viewMode === 'POS'), isStandby, documentHidden, hasOpenShiftOwner: Boolean(openShiftOwner) })`.
       - Si retorna `null` (ej. `isStandby` o minimizado en la noche sin turno abierto), no crear `setInterval` (`0 req/noche`); al salir de `isStandby` (`onWake`) o volver a `visible`, ejecutar 1 `pollPrincipalKeepalive()` con cooldown de `15s`.
       - Usar `useEtagCache: true` en `posFetch('/api/pos?...&scope=live')` (`:417`) para recibir `304` cuando no haya cambios ni impresiones pendientes.
     - En el timer de actualizaciones (`:373-385`): conservar intactos el chequeo de arranque + retries `6s`/`20s` + listener `'online'` (con cooldown de `30s` para no repetir en microcortes) de `WP-UPD-01` y `WP-BOOT-FIX-02`, cambiando únicamente el `setInterval` periódico de `30 * 60 * 1000` a `2 * 60 * 60 * 1000` (`2 horas`) y omitiendo el tick periódico si `isStandby || document.visibilityState === 'hidden'`.

  3. **`components/comandero/ComanderoMobileApp.tsx` `[MODIFICAR]`:**
     - **Eliminar descarga ciega `% 15` (`:314`):** Cambiar `const useLite = !forceFull && hasCatalogRef.current;` (la recarga de catálogo completo ya ocurre automáticamente en `:360-369` cuando `incomingCatVer !== catalogVersionRef.current`).
     - **Intervalo gobernado por `resolveComanderoPollIntervalMs` (`:406-412`):** Escuchar `visibilitychange` (y `CapacitorApp.addListener('appStateChange', ...)` con fallback seguro Web). Pausar polling en `isStandby` o `hidden` (disparando 1 `syncFromServer(false)` al despertar/volver a primer plano con cooldown `10s`); usar `25s` en `LAN_CONNECTED`, `12s` en `CLOUD_CONNECTED` con mesero activo, `45s` en `ComanderoPinScreen`, y backoff `15s..120s` en `RESTAURANT_OFFLINE` / `WAITING_ESTABLISHMENT_WIFI`.
     - **Cortocircuito en `syncFromServer` ante `unchanged: true` (`304`):** Si `fetchComanderoStateSmart` devuelve `unchanged: true`, actualizar `setConsecutiveMisses(0)` y retornar sin re-ejecutar `applyReconciledSnapshot`.
     - **`scheduleQuickLanSync` solo en LAN (`:883-890`):** Ejecutar el pull de `350ms` post-mutación únicamente cuando `transportMode === 'LAN_CONNECTED'` (en `CLOUD_CONNECTED` el `POST` ya devolvió `res.orden`).
     - **Arranque sin `/api/empresa` duplicado (`:505-558`):** Si `loadCachedEmpresaConfig()` ya tiene datos válidos o `lanConfig.hostIp` está configurado (donde `syncFromServer(true)` ya trae `empresaConfig`), omitir el `fetch` directo a `${base}/api/empresa`; subir `verTimer` de `30 min` a `120 min` omitiendo ticks cuando `isStandby || document.hidden` (conservando intactos el check inicial + retry `6s` + `'online'` con cooldown `30s` de `WP-UPD-01`).

  4. **`app/api/pos/route.ts` `[MODIFICAR]`:**
     - **Throttle de heartbeat `pos_cajas.ultima_conexion_at` (`:255-267`):** Consultar primero `getPosCatalogCache()` en memoria; si la caja correspondiente ya tiene `ultima_conexion_at` con antigüedad `< 60_000 ms`, omitir el `UPDATE pos_cajas` en ese `GET`.
     - **Evitar `rpc_reclamar_impresiones_pendientes` cuando la cola está vacía (`:865-875`):** Si `claimPrint === true` pero `impresionesRpc !== null && impresionesRpc.length === 0` (el snapshot delta de esa misma petición ya confirmó `0` impresiones pendientes), saltar la llamada extra a `supabase.rpc('rpc_reclamar_impresiones_pendientes')`.
     - **Caché corto `15s` para `crm_pedidos` activos (`:879-898`):** Cachear en memoria de módulo por `15_000 ms` la lectura de `crm_pedidos` en `scope=live` (invalidando al ejecutar acciones `TOMAR_PEDIDO_CRM_EN_CAJA` / `syncCrmOrderLifecycle`), eliminando un `SELECT` con JOIN en cada poll.
     - **Preservar `mesasEnriquecidas` con `orden_activa` intacto (`:601-608`):** No alterar ninguna propiedad del JSON de respuesta.

  5. **`app/api/pos/comandero-bridge/route.ts` `[MODIFICAR]`:**
     - **Throttle de heartbeat (`:137-140`):** Solo ejecutar `UPDATE pos_cajas SET ultima_conexion_at` si `ctx.terminal.ultima_conexion_at` es nulo o tiene `> 60_000 ms`.
     - **Soporte `ETag` / `304 Not Modified` en `GET ?lite=1`:** Calcular hash SHA-1 ligero sobre `{ catalogVersion, hasOpenShift: ctx.hasOpenShift, principalOnline: ctx.principalOnline, principalIp: ctx.principalRow?.ip_local, mesas, ordenesSig }` y responder `304` con header `ETag` cuando coincida con `If-None-Match`.

  6. **`app/cocina/page.tsx` y `app/api/pos/kds/route.ts` `[MODIFICAR]`:**
     - En `app/api/pos/kds/route.ts`: calcular `ETag` SHA-1 de `kdsOrdenes` y retornar `304 Not Modified` ante `If-None-Match` coincidente.
     - En `app/cocina/page.tsx`:
       - Intentar primero lectura LAN `:4545` (`lanGetState` / `lanWaitChange` usando `loadElianaPosConfig().ipCajaPrincipal` o `window.location.host` si `port === '4545'`), filtrando órdenes activas con ítems `COMANDADO` igual que `KitchenKanbanBoard` en Desktop/Android (`$0` invocaciones Cloud cuando hay LAN).
       - Si no hay LAN `:4545` disponible, usar `posFetch('/api/pos/kds', { useEtagCache: true })` cada **`10_000 ms` (`10s`)** en vez de `2.0s`, pausando cuando `document.visibilityState === 'hidden'` y refrescando al volver a `visible`.

  7. **`components/desktop/DesktopCloseGuard.tsx`, `app/chat-bot/page.tsx` y `app/costeo-diario/page.tsx` `[MODIFICAR]`:**
     - `DesktopCloseGuard.tsx:91-118`: en Tauri Desktop, intentar primero `fetch('http://127.0.0.1:4545/lan/state')` (`$0` Cloud); solo caer a `/api/pos?scope=live` si `:4545` no responde, subiendo el intervalo de `30s` a `120_000 ms` (`2 min`) y omitiendo si `document.visibilityState === 'hidden'`.
     - `app/chat-bot/page.tsx:118-203`: pausar el `setInterval` cuando `document.visibilityState === 'hidden'` (refrescando en `visibilitychange → visible`), subir el intervalo de `3.5s` a `15_000 ms` (`15s`), y llamar `cargarMensajesSilencioso(actual.chat_id)` **únicamente si `chatActualizado.ultimo_mensaje_at !== actual.ultimo_mensaje_at`**.
     - `app/costeo-diario/page.tsx:1792-1800`: guardar `lastCatalogFetchAtRef` y aplicar cooldown de `60_000 ms` en `handleFocusOrVisible` (los cambios explícitos desde otras pestañas siguen llegando al instante vía `BroadcastChannel('catalogo_sync_channel')` y `storage` event).

  8. **`tests/posCloudPollingPolicy.test.ts` `[NUEVO]`:**
     - Tests unitarios Vitest verificando:
       1. `CAJA_AUXILIAR` y `COMANDERO_PC` con `lanHostReachable = true` devuelven `null` (`0` polling Cloud).
       2. `CAJA_PRINCIPAL` con turno abierto visible devuelve `30_000 ms`; sin turno devuelve `180_000 ms`; en `Standby` o `documentHidden` sin turno devuelve `null` (`0` polling nocturno).
       3. `resolvePrincipalKeepaliveIntervalMs` devuelve `null` en Standby/oculto sin turno y `60_000 ms` en Hub con turno abierto.
       4. `resolveComanderoPollIntervalMs` devuelve `null` en Standby/oculto, `25_000 ms` en LAN, `12_000 ms` / `45_000 ms` en Cloud y backoff exponencial hasta `120_000 ms` en `RESTAURANT_OFFLINE`.
       5. `computeCloudRetryBackoffMs`, `getEarliestOutboxReadyAtMs` (freno de `/api/health` cuando toda la cola está en `WAITING_BACKOFF`), `shouldRunFocusRefresh` y manejo `ETag 304` + `429` en `posApiClient`.

- **Riesgos de regresión:**
  - **Impresión remota Cloud (`claim_print=1`):** Solo ocurre cuando una Comandera Android opera fuera del Wi-Fi local (4G) y además hay turno abierto en Caja Principal. Con `hasOpenShift === true`, Caja Principal sigue consultando cada `30s` (visible) o `180s` (minimizada), y si una Comandera está en Wi-Fi LAN imprime directo por `:4545/lan/print` en `<50ms` sin pasar por `pos_cola_impresion`.
  - **Invalidación de catálogos (`WP-CAT-01`):** Al conservar `catalogVersion` (`cv1:...`) en cada respuesta `scope=live` y dentro de la firma del `ETag` (`app/api/pos/route.ts:972`), cualquier cambio de precio, producto, usuario o impresora cambia inmediatamente el `ETag` (rompiendo el `304`), entrega el nuevo `catalogVersion` y dispara `fetchPosState('full', { force: true })` sin depender del eliminado `warmTimer`.

- **Criterios de verificación obligatorios de cierre (`WP-CLOUD-OPT-01` + `WP-CLOUD-OPT-02`):**
  1. `npx tsc --noEmit` → `0` errores de tipos.
  2. `npx vitest run` → `100%` suites en verde (incluyendo `tests/posCloudPollingPolicy.test.ts`, `tests/posEndToEndEcosystemParity.test.ts` y `tests/servicioVoluntarioPropina.test.ts`).
  3. `cargo test --manifest-path src-tauri/Cargo.toml` → `100%` tests Rust en verde.
  4. `npm run pos:build:ui` y `npm run comandero:build:ui` → bundles Vite Desktop y Android compilados sin imports `next/*`.
  5. `npm run build` → compilación de producción Next.js limpia + verificación de finales de línea **LF (`\n`)** y `0` archivos en `supabase/migrations/`.

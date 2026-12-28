# WP-AUTO-RECONNECT-FIX-01 — Auto-Reconexión Determinística a Verde (`En línea`) y Drenado Automático en las 3 Terminales

- **Estado:** Plan quirúrgico auditado (listo para ejecución por etapas en **Helium Medium**)
- **Alcance:** `PRINCIPAL` (`CAJA_PRINCIPAL`), `AUXILIAR` (`SECUNDARIA` / `CAJA_AUXILIAR`) y `COMANDERO` (`COMANDERO_PC` en `PosAppShell` + `ComanderoMobileApp` Android/Web)
- **Restricciones duras:** `100% LF` (`\n`), `0` migraciones SQL, `0` imports `next/*` en `lib/` y `components/`, preservación `100%` de `WP-CLOUD-OPT-01..02` en estado `En línea`, `PosAppShell.tsx` aislado en su propia etapa, `npm run pos:build` único al cierre (PROHIBIDO `comandero:build:apk` y `git push`).
- **Límite obligatorio de respuesta por etapa (Helium Medium):** **Máximo 5 líneas** en chat al cerrar cada etapa.

---

## 1. Diagnóstico Forense (Auditoría Solo Lectura)

### 1.1 `circuitHalfOpenTimer` y backoff acumulado en `lib/posApiClient.ts`
1. **Muerte silenciosa del timer en offline explícito (`lib/posApiClient.ts:1019-1028`, `1106-1111`):**
   - Cuando `recordPosCloudFailure()` abre el circuito mientras `isNavigatorExplicitlyOffline() === true`, **ni siquiera programa** `scheduleCircuitHalfOpenTimer`.
   - Si el timer ya estaba programado antes de perder enlace físico y vence mientras `navigator.onLine === false`, limpia `circuitHalfOpenTimer = null` y **muere sin pasar a `HALF_OPEN` ni reprogramarse**, dejando `posCloudCircuitState.status === 'OPEN'` sin emitir `POS_CLOUD_CIRCUIT_READY_EVENT` cuando vuelve la red.
2. **Timestamp `nextProbeAtMs` en el pasado y penalización de hasta `300 s` (`lib/posApiClient.ts:1034-1054`, `1091-1114`):**
   - Con `navigator.onLine === false`, `getPosCloudCircuitState()` retorna `nextProbeAtMs = openedAtMs + cooldownMs`; pasados los primeros `15 s`, ese valor queda en el pasado y fuerza a `scheduleReconnectCheck` (`Math.max(1000, nextProbeAtMs - Date.now() + 150)`) a girar cada `1 s`.
   - Con WAN/ISP caído y router local encendido (`navigator.onLine === true`), `failureCount` crece en cada poll/mutación hasta `60_000 ms` (`polling`) o **`300_000 ms` (`5 min`, `mutation`)**. Además, en `HALF_OPEN` el umbral baja a `threshold = 1` incluso para `polling`: **un solo fallo transitorio reabre el circuito con todo el `failureCount` viejo acumulado**.
3. **Lectura no reactiva en render (`components/pos/PosAppShell.tsx:6047`, `6177`):**
   - `resolveCashierSyncIndicatorState` lee `circuitOpen: getPosCloudCircuitState().isOpen` directo de memoria de módulo sin estado React suscrito a transiciones del circuito.

### 1.2 Evento `window 'online'` y estabilización DNS (`2–5 s`) en Windows WebView2
1. **Disparo único sin gracia DNS en `PosAppShell.tsx:2906-2908`:**
   - `goOnline` solo ejecuta `void syncBidirectionalWithCloud()` una vez en `t = 0 ms`, sin resetear `failureCount`/circuito, sin cancelar el `reconnectTimer` viejo (que puede estar durmiendo `60–300 s`) y sin reintentos escalonados.
   - En Windows WebView2, `window 'online'` dispara apenas sube la interfaz Wi-Fi/Ethernet, **2–5 s antes** de que DNS/gateway resuelvan. La sonda única `/api/health` falla en `t = 0 ms` (`ERR_NAME_NOT_RESOLVED`), deja `phase = 'ERROR'` y `isOnline = false`; si un poll o mutación entra durante esos `2–5 s` con el circuito en `HALF_OPEN`, `recordPosCloudFailure` lo reabre con el cooldown largo acumulado.
2. **Omisión de sync en `ComanderoMobileApp.tsx:484-490`:**
   - En Comandero Móvil/Web, `window 'online'` únicamente invoca `checkApkVersion(true)`; **nunca resetea `consecutiveMisses` ni ejecuta `syncFromServer()`**, dejando la terminal atrapada en el backoff offline de hasta `120_000 ms` (`2 min`).

### 1.3 Lazo de reconexión (`scheduleReconnectCheck` + `syncBidirectionalWithCloud` + `fetchPosState`)
1. **Bloqueo mutuo con circuito `OPEN` (`PosAppShell.tsx:1791`, `2349-2355`, `2917-2936`, `2960`):**
   - Sin `forceNow: true`, `syncBidirectionalWithCloud` aborta de inmediato si `circuitState.status === 'OPEN'` (`bypassCircuit: false`), `fetchPosState('live')` aborta si `isOpen`, y `lanDrainTimer` (`1.5 s` en `PRINCIPAL`) aborta si `!isOnlineRef.current`. Durante toda la ventana `OPEN` (`60–300 s`), **no hay sonda `/api/health` ni drenado de outbox**.
2. **`cloudFailureStreakRef.current` sin resetear tras `/api/health` ni `SYNC_OUTBOX_BATCH` (`PosAppShell.tsx:2396`, `2583`, `2849`):**
   - Ni `/api/health` `200 OK` ni `SYNC_OUTBOX_BATCH` `200 OK` ponen `cloudFailureStreakRef.current = 0`.
   - En `AUXILIAR` y `COMANDERO_PC`, `fetchPosState('live')` (`línea 2847`) entra al fast-path `shouldReadPrimaryLanBus` (`lanGetState` en `:4545`, `líneas 1370-1387`), que **tampoco resetea `cloudFailureStreakRef.current` y vuelve a forzar `setLanConnected(true)`**, haciendo fallar la guarda `cloudFailureStreakRef.current === 0` (`línea 2849`).
   - En `PRINCIPAL`, si el `fetchPosState` posterior al drenaje sufre un único timeout frío (`6.5 s`), `cloudFailureStreakRef` (aún `>= 1`) sube a `>= 2` y **revierte `setIsOnline(false)` / `setLanConnected(true)` a amarillo aunque la cola ya quedó en `0`**.
3. **Fuga de `pendingLanCountRef` y acople `lanConnected` vs `lanHostReachable` en `AUXILIAR` / `COMANDERO_PC`:**
   - Si `runLanFallback` corrió en `AUXILIAR`/`COMANDERO_PC` (`línea 1906`), incrementó `pendingLanCountRef.current += 1`, pero `syncBidirectionalWithCloud` nunca lo limpia cuando `shouldReadLocalLan === false` (`línea 2431`), dejando el lazo de reconexión disparando en falso tras volver a estar online.
   - `lanGetState`, `lanWaitChange` y `LAN_PRIMARY_4545` setean `setLanConnected(true)` incondicionalmente aunque la nube esté sana, mezclando *"bus `:4545` alcanzable"* (`lanHostReachable`) con *"terminal en contingencia local"* (`lanConnected`).

### 1.4 Verificación Punto 4: ¿Solo visual o también sin drenado de outbox?
- **Ocurrieron AMBOS efectos según el rol y el instante de reconexión:**
  1. **Bloqueo real del drenado de outbox en `PRINCIPAL` (y `localOfflineQueue`):** Cuando el fallo transitorio de DNS (`2–5 s` tras `window 'online'`) o la caída prolongada de WAN dejaba el circuito en `OPEN` con `failureCount` alto (`60–300 s`) o `circuitHalfOpenTimer` muerto, `syncBidirectionalWithCloud`, `fetchPosState` y `lanDrainTimer` quedaban simultáneamente bloqueados; **el outbox NO se drenaba automáticamente hasta vencer el cooldown largo o forzar sync manual**. Además, aun después de drenar a `0`, la falta de reset de `cloudFailureStreakRef` podía devolver el badge a amarillo ante un solo hipo en el pull final.
  2. **Estado amarillo 100% visual/pegado con operaciones ya sincronizadas en `AUXILIAR` y `COMANDERO_PC`:** Sus operaciones offline viven en `LanStore :4545` de `Caja Principal` (que sí las drena a Supabase al recuperar red, quedando la cola real en `0`), pero al tener `resolvePosCloudPollIntervalMs === null` con `:4545` activo y `fetchPosState` cortocircuitado a `lanGetState` (`setLanConnected(true)` sin tocar Cloud), quedaban pegadas en amarillo (`isOnline: false`, `lanConnected: true`) con `0` operaciones pendientes.

---

## 2. Arquitectura Objetivo e Invariantes (`WP-CLOUD-OPT-01..02`)

1. **Sonda liviana exclusiva en estado degradado (`12 s`, dentro de `10–15 s`):**
   - Mientras `!isOnline || circuitOpen || lanConnected || pendingLanCount > 0 || offlineQueue.length > 0` (y `!isLanHostedWeb && navigator.onLine !== false`), un único timer de recuperación ejecuta `/api/health` (`bypassCircuit: true`, `timeoutMs: 3500`) cada `12_000 ms` en **`PRINCIPAL`, `AUXILIAR` y `COMANDERO_PC`** (y cada `15_000 ms` en **`ComanderoMobileApp`** solo mientras `transportMode` sea `RESTAURANT_OFFLINE` o `WAITING_ESTABLISHMENT_WIFI`).
2. **Cero sondas extra en estado sano (`100% WP-CLOUD-OPT-01..02`):**
   - Apenas la terminal alcanza `isOnline === true && !circuitOpen && !lanConnected && pendingLanCount === 0 && offlineQueue.length === 0` (o `LAN_CONNECTED` / `CLOUD_CONNECTED` en APK), el timer de recuperación **se detiene por completo (`null`, `0` llamadas a `/api/health`)**, manteniendo intactos los intervalos de `resolvePosCloudPollIntervalMs` y `resolveComanderoPollIntervalMs`.
3. **Convergencia garantizada en `≤ 15–20 s` al volver internet:**
   - Al responder `/api/health` `200 OK` JSON `{ ok: true }`:
     - **(a)** Circuito pasa a `CLOSED` (`failureCount = 0`, evento reactivo emitido) y `cloudFailureStreakRef.current = 0`.
     - **(b)** Se drenan `pendingLanOps` y `localOfflineQueue` (y en `!shouldReadLocalLan` se normaliza `pendingLanCount = 0`).
     - **(c)** El estado converge sin clics ni reinicio a `isOnline: true`, `lanConnected: false`, `phase: 'IDLE'` -> badge verde **`En línea`** en las 3 terminales.

---

## 3. Plan Quirúrgico de Ejecución por Etapas (Helium Medium)

> **REGLA GLOBAL PARA HELIUM MEDIUM EN CADA ETAPA:**
> - Editar **únicamente** los archivos listados en la etapa (`100% LF`, `0` `next/*`, diffs quirúrgicos).
> - **Respuesta máxima en chat por etapa: 5 líneas** (archivos tocados, cambio clave y resultado de compuerta).

### Etapa 1 — Circuit Breaker Resiliente y Política Pura de Sondeo Degradado
- **Archivos a modificar (2):**
  1. `lib/posCloudPollingPolicy.ts`
  2. `lib/posApiClient.ts`
- **Cambios quirúrgicos exactos:**
  - En `lib/posCloudPollingPolicy.ts` (puro, `0` React/`next/*`, **sin alterar** firmas ni retornos existentes de `resolvePosCloudPollIntervalMs`, `resolvePrincipalKeepaliveIntervalMs` ni `resolveComanderoPollIntervalMs`):
    - Exportar `POS_OFFLINE_HEALTH_PROBE_INTERVAL_MS = 12_000`, `COMANDERO_OFFLINE_HEALTH_PROBE_INTERVAL_MS = 15_000` y `POS_ONLINE_EVENT_RETRY_DELAYS_MS = [300, 2_500, 6_000, 12_000] as const`.
    - Exportar `shouldRunOfflineHealthRecoveryProbe(input: { isLanHostedWeb: boolean; navigatorOffline: boolean; isOnline: boolean; circuitOpen: boolean; lanConnected: boolean; pendingLanCount: number; offlineQueueLength: number }): boolean`:
      - Retorna `false` si `isLanHostedWeb || navigatorOffline`.
      - Retorna `true` solo si `!isOnline || circuitOpen || lanConnected || pendingLanCount > 0 || offlineQueueLength > 0`; en caso contrario retorna `false` (`0` sondas cuando está `En línea` y colas en `0`).
    - Exportar `resolveOfflineRecoveryDelayMs(params: { shouldProbe: boolean; isOnline: boolean; circuitOpen: boolean; earliestOutboxReadyAtMs: number | null; nowMs: number }): number | null`:
      - Si `!shouldProbe`, retorna `null` (detiene timer).
      - Si `!isOnline || circuitOpen`, retorna `POS_OFFLINE_HEALTH_PROBE_INTERVAL_MS` (`12_000`).
      - Si `isOnline && !circuitOpen` (solo quedan ops en backoff), retorna `earliestOutboxReadyAtMs && earliestOutboxReadyAtMs > nowMs ? Math.min(30_000, Math.max(1_000, earliestOutboxReadyAtMs - nowMs + 100)) : POS_OFFLINE_HEALTH_PROBE_INTERVAL_MS`.
  - En `lib/posApiClient.ts`:
    - Exportar `POS_CLOUD_CIRCUIT_STATE_EVENT = 'eliana-pos-cloud-circuit-state'` y despacharlo en cada cambio efectivo de `status` (`OPEN`, `HALF_OPEN`, `CLOSED`).
    - En `scheduleCircuitHalfOpenTimer` y `recordPosCloudFailure`: si `isNavigatorExplicitlyOffline() === true` al abrir o al vencer el timer, activar `pendingHalfOpenOnOnline = true` y reprogramar verificación liviana (`5_000 ms`) o liberar inmediatamente a `HALF_OPEN` en cuanto `isNavigatorExplicitlyOffline()` pase a `false` (evitando que el circuito muera en `OPEN`).
    - En `getPosCloudCircuitState(nowMs)`:
      - Si `isNavigatorExplicitlyOffline()` es `true`, retornar `nextProbeAtMs: nowMs + POS_CLOUD_CIRCUIT_COOLDOWN_MS` (nunca en el pasado).
      - Si `pendingHalfOpenOnOnline && !isNavigatorExplicitlyOffline() && posCloudCircuitState.status === 'OPEN'`, transicionar a `HALF_OPEN`, limpiar flag y emitir eventos.
    - Exportar `preparePosCloudCircuitForReconnect(nowMs = Date.now()): void`: limpia `circuitHalfOpenTimer`, limpia `pendingHalfOpenOnOnline`, cambia `OPEN -> HALF_OPEN`, acota `failureCount = Math.min(posCloudCircuitState.failureCount, 1)` y abre ventana de gracia DNS `reconnectGraceUntilMs = nowMs + 8_000` durante la cual un fallo transitorio en `recordPosCloudFailure` no incrementa `failureCount` por encima de `1` (máx. cooldown `15 s`, nunca `60–300 s`).
    - Exportar `probePosCloudHealthLightweight(timeoutMs = 3500): Promise<boolean>`: hace `posFetch('/api/health', { cache: 'no-store', timeoutMs, bypassCircuit: true })` + `parseJsonSafe`; si `res.ok && parsed.ok && parsed.data?.ok`, llama `recordPosCloudSuccess()` y retorna `true`; ante fallo transitorio de red/DNS retorna `false` sin inflar `failureCount`.
- **Compuerta Etapa 1:** `npx tsc --noEmit` y `npx vitest run tests/posCloudPollingPolicy.test.ts`.
- **Límite respuesta Helium Medium:** Máx. 5 líneas.

---

### Etapa 2 — Lazo de Reconexión, Desacople `lanConnected` y Drenado en `PosAppShell.tsx` (Aislado)
- **Archivo único a modificar (1):**
  1. `components/pos/PosAppShell.tsx`
- **Cambios quirúrgicos exactos:**
  - **Estado reactivo `circuitOpen`:** añadir `const [circuitOpen, setCircuitOpen] = useState<boolean>(() => getPosCloudCircuitState().isOpen)` sincronizado mediante listener a `POS_CLOUD_CIRCUIT_STATE_EVENT`, `POS_CLOUD_CIRCUIT_CLOSED_EVENT` y `POS_CLOUD_CIRCUIT_READY_EVENT`; pasar `circuitOpen` a `resolveCashierSyncIndicatorState` (mobile y desktop header).
  - **Separación `lanHostReachable` vs `lanConnected`:**
    - Crear helper local `computeEffectiveDegradedLanConnected()` que retorne `true` **solo** si `posRuntimeRef.current.isLanHostedWeb || !isOnlineRef.current || getPosCloudCircuitState().isOpen || pendingLanCountRef.current > 0 || offlineQueueRef.current.length > 0`.
    - En los caminos LAN-First de `AUXILIAR` y `COMANDERO_PC` (`initialFetch` `línea 1666`, `probeInitialLan` `línea 1711`, `lanWaitChange` `línea 1744`, `fetchPosState` `shouldReadPrimaryLanBus` `línea 1385` y `executePosAction` `LAN_PRIMARY_4545` `línea 2009`), mantener `setLanHostReachable(true)` pero usar `setLanConnected(computeEffectiveDegradedLanConnected())` en lugar de `setLanConnected(true)` fijo.
  - **Higiene de `cloudFailureStreakRef` y `pendingLanCountRef` en `syncBidirectionalWithCloud`:**
    - Cuando `!isOnlineRef.current || getPosCloudCircuitState().isOpen`, **no abortar** en `status === 'OPEN'`: ejecutar la sonda `/api/health` con `bypassCircuit: true` y `timeoutMs: 3500` (salvo que `navigator.onLine === false`).
    - Al recibir `/api/health` `200 OK` (validando JSON `{ ok: true }` con `parseJsonSafe`) y al recibir `SYNC_OUTBOX_BATCH` `200 OK`, resetear explícitamente `cloudFailureStreakRef.current = 0` además de `recordPosCloudSuccess()`.
    - Si `!shouldReadLocalLan` (`SECUNDARIA` / `COMANDERO_PC`) y `pendingLanCountRef.current !== 0`, resetear `pendingLanCountRef.current = 0` y `setPendingLanCount(0)`.
    - Al finalizar con `afterAckOpsLength === 0 && remainingLocalLength === 0`: si `usesPrimaryLanBusFirst && lanHostReachableRef.current && !needFullPull`, refrescar desde `lanGetState` sin pisar `isOnline: true` ni encender `lanConnected: true`; garantizar al cierre `setIsOnline(true)`, `setLanConnected(false)` y `syncDiagnosticsRef.current.phase = 'IDLE'`.
  - **Reemplazo de `goOnline`, `goOffline` y `scheduleReconnectCheck` (`líneas 2902-2979`):**
    - `goOnline`: invoca `preparePosCloudCircuitForReconnect()`, cancela `reconnectTimer` y lanza timers escalonados (`POS_ONLINE_EVENT_RETRY_DELAYS_MS`: `300 ms`, `2500 ms`, `6000 ms`, `12000 ms`) que ejecutan `syncBidirectionalWithCloud()` solo mientras `shouldRunOfflineHealthRecoveryProbe(...)` siga siendo `true` (cancelando los restantes apenas pase a verde con colas en `0`).
    - `goOffline`: `setIsOnline(false)` y cancela timers en espera de enlace.
    - `scheduleReconnectCheck`: evalúa `shouldRunOfflineHealthRecoveryProbe` + `resolveOfflineRecoveryDelayMs`; si devuelve `null` (terminal `En línea`, circuito `CLOSED`, `lanConnected === false`, colas en `0`), **no programa `setTimeout` (`0` sondas `/api/health`)**. El `useEffect` re-arma la programación cuando `isOnline`, `circuitOpen`, `lanConnected`, `pendingLanCount` o `offlineQueue.length` entran en estado degradado.
- **Compuerta Etapa 2:** `npx tsc --noEmit`.
- **Límite respuesta Helium Medium:** Máx. 5 líneas.

---

### Etapa 3 — Reconexión Automática y Sonda Degradada en `ComanderoMobileApp.tsx`
- **Archivo único a modificar (1):**
  1. `components/comandero/ComanderoMobileApp.tsx`
- **Cambios quirúrgicos exactos:**
  - Importar `COMANDERO_OFFLINE_HEALTH_PROBE_INTERVAL_MS` desde `@/lib/posCloudPollingPolicy`.
  - En el listener `window 'online'`:
    - Resetear `setConsecutiveMisses(0)` y lanzar ráfaga escalonada anti-DNS (`[400, 3_000, 8_000]` ms) que invoque `void syncFromServer(false)` únicamente si `transportModeRef.current` sigue en `'WAITING_ESTABLISHMENT_WIFI'` o `'RESTAURANT_OFFLINE'` (limpiando los timers al desmontar o apenas pase a `'LAN_CONNECTED'` / `'CLOUD_CONNECTED'`).
  - Añadir `useEffect` liviano exclusivo para estado degradado (`transportMode === 'WAITING_ESTABLISHMENT_WIFI' || transportMode === 'RESTAURANT_OFFLINE'`):
    - Pausado (`0` sondas) cuando `showLanSetup`, `documentHidden`, `isStandby && !activeWaiter`, `navigator.onLine === false`, o apenas `transportMode` sea `'LAN_CONNECTED'` o `'CLOUD_CONNECTED'`.
    - Cada `COMANDERO_OFFLINE_HEALTH_PROBE_INTERVAL_MS` (`15_000 ms`), ejecuta sonda liviana (`probeLanHost` `1200 ms` si hay `lanConfig.hostIp`, y/o `GET ${cloudBase}/api/health` `3000 ms` si hay `lanConfig.deviceToken`); al detectar `ok === true`, hace `setConsecutiveMisses(0)` y dispara `void syncFromServer(false)` inmediato para volver a `En línea` en `≤ 15 s` sin tocar `resolveComanderoPollIntervalMs`.
- **Compuerta Etapa 3:** `npx tsc --noEmit`.
- **Límite respuesta Helium Medium:** Máx. 5 líneas.

---

### Etapa 4 — Suite Vitest E2E de Reconexión en las 3 Terminales + Compuertas y `pos:build` Único
- **Archivo nuevo a crear (1):**
  1. `tests/posAutoReconnectCycle.test.ts`
- **Cobertura obligatoria de la suite Vitest (`vi.useFakeTimers()`):**
  1. **Circuit Breaker tras desconexión prolongada (`> cooldown`, ej. `5 min`):**
     - Verifica que `circuitHalfOpenTimer` vencido durante `navigator.onLine === false` no deja el circuito muerto en `OPEN` al volver `navigator.onLine = true`.
     - Verifica que `preparePosCloudCircuitForReconnect()` absorbe fallos transitorios DNS durante los primeros `2–5 s` post-`online` sin escalar el cooldown a `60–300 s`.
  2. **Convergencia automática (`≤ 15–20 s`) y drenado de colas en las 3 terminales:**
     - Simula ciclo completo: operación offline con red caída (`> cooldown`) -> encolado de operaciones -> retorno de internet (con `1` fallo DNS inicial y luego `/api/health` `200 OK`) -> verifica transición automática sin clics manuales a `circuit.status === 'CLOSED'`, `isOnline === true`, `lanConnected === false`, `phase === 'IDLE'`, `resolveCashierSyncIndicatorState(...).variant === 'ONLINE'` (`En línea`) y colas `pendingLanOps` + `localOfflineQueue` drenadas a `0` en **`PRINCIPAL`**, **`AUXILIAR` (`SECUNDARIA`)** y **`COMANDERO` (`COMANDERO_PC` + `ComanderoMobileApp`)**.
  3. **Preservación `100%` de `WP-CLOUD-OPT-01..02` en estado `En línea`:**
     - Una vez alcanzado `isOnline: true`, `circuitOpen: false`, `lanConnected: false` y colas en `0`, avanza `10 min` (`600_000 ms`) y comprueba exactamente **`0` sondas adicionales** a `/api/health` (`shouldRunOfflineHealthRecoveryProbe === false` y `resolveOfflineRecoveryDelayMs === null`).
- **Compuertas obligatorias de cierre (ejecutar en orden):**
  1. `npx tsc --noEmit`
  2. `npx vitest run tests/posAutoReconnectCycle.test.ts tests/posCloudPollingPolicy.test.ts`
  3. `git diff --check` + verificación de finales de línea `100% LF` (cero bytes `0x0D` en archivos tocados y en `docs/WP-AUTO-RECONNECT-FIX-01.md`)
  4. **Build Desktop único al final:** `npm run pos:build` *(PROHIBIDO ejecutar `npm run comandero:build:apk` y PROHIBIDO `git push`)*.
- **Límite respuesta Helium Medium:** Máx. 5 líneas.

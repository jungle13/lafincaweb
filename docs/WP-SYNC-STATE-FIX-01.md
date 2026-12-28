# Plan de Trabajo Quirúrgico: `WP-SYNC-STATE-FIX-01`

> **Alcance:** Corrige dos bugs reales confirmados en producción sin tocar timers ni ahorro de polling de `WP-CLOUD-OPT-01..02`.
> **Restricciones:** 100% finales de línea `LF` (`\n`) · **0 migraciones SQL** · **0 imports `next/*`** en `lib/`, `components/` o `pos-desktop/` · **NO ejecutar `npm run pos:build` ni `comandero:build:apk`** hasta validación del deploy en Vercel y confirmación explícita del usuario.

---

## Resumen de Archivos a Tocar

| Acción | Ruta | Propósito |
| :--- | :--- | :--- |
| `[MODIFICAR]` | `lib/posShiftResolutionModel.ts` | Helper puro `sanitizeUsernameSlug` + `resolveSessionUsernameCascade` (sin nulos). |
| `[MODIFICAR]` | `app/api/pos/route.ts` | Fix Bug 2 en `ensureOutboxSessionReconciled` y blindaje en `ABRIR_TURNO_CAJA`. |
| `[MODIFICAR]` | `lib/posApiClient.ts` | Evento `POS_CLOUD_CIRCUIT_CLOSED_EVENT` y blindaje HTTP `304` huérfano en `posFetch`. |
| `[MODIFICAR]` | `components/pos/PosAppShell.tsx` | Fix Bug 1 en `fetchPosState`, `executePosAction`, `syncBidirectionalWithCloud` y reconexión. |
| `[NUEVO]` | `tests/posSyncStateAndSessionUsernameFix.test.ts` | Cobertura Vitest de `304`/LAN-first/recuperación `isOnline` y `usuario_username` no nulo. |

---

## Etapa 1 — Resolución determinista de `usuario_username` (Motor Puro)

**Objetivo:** Centralizar la resolución en cascada no nula para sesiones de caja en un módulo puro sin dependencias de React ni `next/*`.

- **Archivo:** `lib/posShiftResolutionModel.ts` `[MODIFICAR]`
- **Cambios puntuales:**
  1. Exportar `sanitizeUsernameSlug(raw: unknown): string | null`:
     - Descarta `null`, `undefined`, `""`, `"null"`, `"undefined"`.
     - Normaliza a minúsculas ASCII (`[a-z0-9._-]+`), colapsando espacios/acentos/guiones.
  2. Exportar `resolveSessionUsernameCascade(input)`:
     ```ts
     export function resolveSessionUsernameCascade(input: {
       payloadUsername?: unknown;
       authSessionUsername?: unknown;
       authSessionName?: unknown;
       dbMatchedUsername?: unknown;
       cajeroNombre?: unknown;
       cajaNombre?: unknown;
       fallback?: string;
     }): string
     ```
     Orden estricto de precedencia:
     1. Payload explícito de la acción/sesión (`usuario_username` → `cashier_username` → `username`).
     2. Usuario autenticado en token/sesión (`authSessionUsername`), **solo si** la operación no pertenece a otro cajero explícito en replay multi-caja (`!cajeroNombre` o `authSessionName` coincide con `cajeroNombre`, para no atribuir turnos de `CAJA AUXILIAR 1 / JENIFER` al token de `CAJA PRINCIPAL`).
     3. Resultado de búsqueda en `libro_caja_usuarios` por `usuario_id`/`cajero_id` o `cajero_nombre` (`dbMatchedUsername`).
     4. Token autenticado (`authSessionUsername`) si existe y no se usó arriba.
     5. Fallback determinista no nulo: slug de `cajeroNombre` (ej. `'JENIFER'` → `'jenifer'`) → slug de `cajaNombre` → `'sistema_pos'`.
- **Riesgo de regresión:** Ninguno (funciones puras aditivas).

---

## Etapa 2 — Backend Bug 2: `ensureOutboxSessionReconciled` y `ABRIR_TURNO_CAJA`

**Objetivo:** Eliminar el `HTTP 400` (`23502`) por `usuario_username: null` en `libro_caja_sesiones` y el `HTTP 409` (`23503`) en cascada sobre `pos_auditoria_eventos`.

- **Archivo:** `app/api/pos/route.ts` `[MODIFICAR]`
- **Cambios puntuales:**
  1. **`ensureOutboxSessionReconciled` (alrededor de L1313–L1404) y su llamada en `SYNC_OUTBOX_BATCH` (L6701):**
     - Pasar `reqSession` en `ctx` (`{ cajaNombre, cajeroNombre, todayStr, reqSession }`).
     - Antes del `.from('libro_caja_sesiones').insert(...)` (L1370), si el payload no trae username válido (`usuario_username` / `cashier_username` / `username`), ejecutar **1 query acotada** (`limit(1)`) a `libro_caja_usuarios`:
       - Primero por `id = body.usuario_id || body.cajero_id` (si es UUID válido).
       - Si no hay match, por `.ilike('nombre_cajero', resolvedCajeroNombre)`.
     - Resolver `usuario_username` con `resolveSessionUsernameCascade(...)`.
     - Incluir **`usuario_username`** obligatoriamente en el `.insert({ ..., usuario_username })` de `libro_caja_sesiones`.
     - En el manejo de colisión `23505` (L1387–L1400), filtrar por `targetCajaId ? .eq('caja_id', targetCajaId) : .ilike('caja_nombre', targetCajaNombre)` para cubrir `idx_libro_caja_sesiones_unica_abierta`.
  2. **`ABRIR_TURNO_CAJA` (L2213–L2365):**
     - Pasar `resolvedUsername` final por `resolveSessionUsernameCascade(...)` antes de armar `insertSesionPayload` (L2358), evitando valores `""` o `"null"` si un registro de `libro_caja_usuarios` tuviera `username` nulo/vacío.
- **Riesgo de regresión:** Bajo. Respeta idempotencia UUID v4 e índice único parcial `idx_libro_caja_sesiones_unica_abierta`.
- **Despliegue:** Suficiente con `npx vercel --prod --yes --scope elianapos` para resolver de inmediato incluso ops ya encoladas en `sync_outbox` de terminales instaladas.

---

## Etapa 3 — Cliente HTTP Bug 1: Blindaje `304` y evento de cierre de circuito

**Objetivo:** Evitar que escape un `Response` crudo `304` (`res.ok === false`) sin caché y notificar de forma pasiva cuando el circuit breaker vuelve a `CLOSED`.

- **Archivo:** `lib/posApiClient.ts` `[MODIFICAR]`
- **Cambios puntuales:**
  1. Exportar `POS_CLOUD_CIRCUIT_CLOSED_EVENT = 'eliana-pos-cloud-circuit-closed'`.
  2. En `recordPosCloudSuccess()` (L1067–L1074):
     - Detectar `const wasDegraded = posCloudCircuitState.status !== 'CLOSED' || posCloudCircuitState.failureCount > 0;`.
     - Resetear a `CLOSED`, `failureCount: 0`, `openedAtMs: null`, `lastReason: null`.
     - Si `wasDegraded && typeof window !== 'undefined'`, emitir `window.dispatchEvent(new CustomEvent(POS_CLOUD_CIRCUIT_CLOSED_EVENT))` (0 red, 0 timers).
  3. En `posFetch()` (alrededor de L1506–L1525):
     - Cuando `method === 'GET' && useEtagCache`, pasar `cache: rest.cache ?? 'no-store'` al `fetch()` para impedir `304` generados por caché interna del WebView cuando `posEtagCache` está vacío.
  4. En `resolveEtagResponse()` (L1407–L1444):
     - Si `res.status === 304 && !cached`, ejecutar **1 único reintento limpio** sin header `If-None-Match` y con `cache: 'no-store'`.
     - Si responde `200` con `ETag`, poblar `posEtagCache` y devolver ese `Response` `200`.
     - Garantizar que **nunca** escape `status: 304` hacia `fetchPosState` o `pollPrincipalKeepalive`.
- **Riesgo de regresión:** Bajo. Mantiene intacto el ahorro de ETag/304 cuando la entrada sí está en caché.

---

## Etapa 4 — Estado Sync Bug 1: `PosAppShell.tsx`

**Objetivo:** Eliminar la caída falsa a `isOnline: false`, el atrapamiento en `WAITING_BACKOFF` con `failureCount: 0`, la contaminación de `lanConnected` en `PRINCIPAL` y el parpadeo `En línea` ↔ `Modo local`.

- **Archivo:** `components/pos/PosAppShell.tsx` `[MODIFICAR]`
- **Cambios puntuales:**
  1. **`fetchPosState` (L1267–L1468):**
     - Ajustar `timeoutMs` en L1272 a `scope === 'full' ? 7500 : 6500` (absorbe `rpc_pos_snapshot_delta` + `claim_print=1` en Vercel sin cambiar la cadencia de polling `30 s`/`180 s`).
     - En la rama `X-Eliana-From-Etag-304 === '1'` (L1276–L1283):
       - Evaluar `mustBlockCloud = shouldBlockCloudPayloadForPendingOutbox(...)`.
       - Si `!mustBlockCloud`: ejecutar `setIsOnline(true)`, **`setLanConnected(false)`** y si `phase === 'WAITING_BACKOFF' || phase === 'ERROR'`, pasar `phase = 'IDLE'`.
       - Si `mustBlockCloud`: mantener `setIsOnline(true)` y disparar `void syncBidirectionalFnRef.current?.()` si no hay sync en curso.
     - En la rama `200 OK` con `mustBlockCloud === true` (L1319–L1345): llamar `setIsOnline(true)` antes del `return` (si queda en `false`, bloquea `lanDrainTimer`).
     - En la rama `200 OK` normal (L1352–L1354): limpiar `phase = 'IDLE'` si estaba en `'WAITING_BACKOFF'` o `'ERROR'`.
     - En `!res.ok || !parsed.ok` (L1285–L1292): conservar `parsed.error` (`SyntaxError`) cuando el status sea `2xx`/`304`.
     - En el `catch` (L1426–L1442): **solo** incrementar `cloudFailureStreakRef` y llamar `setIsOnline(false)` cuando **`isOutage === true`** (errores `4xx` de negocio jamás bajan `isOnline`).
  2. **`executePosAction` (L1775–L2002):**
     - Adjuntar `usuario_username` en `fullPayload` (L1780) cuando exista (`activeWaiter?.username || sesionActiva?.usuario_username || user?.username`).
     - En L1998, reemplazar `(lanConnected && !usesPrimaryLanBusFirst)` por:
       ```ts
       !usesPrimaryLanBusFirst &&
         (!isCloudReachableNow ||
           pendingLanCountRef.current > 0 ||
           offlineQueueRef.current.length > 0)
       ```
     - Dentro de `runLanFallback` (L1822), solo llamar `setIsOnline(false)` si `!navigator.onLine || getPosCloudCircuitState().isOpen || !isOnlineRef.current`.
  3. **`syncBidirectionalWithCloud` y `useEffect` de reconexión (L2655–L2762):**
     - Tras `await fetchPosStateRef.current?.(...)` (L2657–L2663), solo reafirmar `setIsOnline(true); setLanConnected(false); syncDiagnosticsRef.current.phase = 'IDLE';` cuando `!getPosCloudCircuitState().isOpen && cloudFailureStreakRef.current === 0`.
     - Escuchar `POS_CLOUD_CIRCUIT_CLOSED_EVENT` (L2719): si `!isOnlineRef.current || syncDiagnosticsRef.current.phase === 'WAITING_BACKOFF' || pendingLanCountRef.current > 0 || offlineQueueRef.current.length > 0`, reiniciar `reconnectTimer` y ejecutar `void syncBidirectionalWithCloud()` (respetando single-flight).
- **Riesgo de regresión:** Bajo. **0 timers nuevos**, **0 cambios** a `WP-CLOUD-OPT-01..02`.

---

## Etapa 5 — Tests Unitarios, Compuertas y Deploy

- **Archivo:** `tests/posSyncStateAndSessionUsernameFix.test.ts` `[NUEVO]`
- **Casos mínimos a cubrir:**
  1. `posFetch` + `304` con caché → devuelve `200` + `X-Eliana-From-Etag-304: 1` y `recordPosCloudSuccess()` emite `POS_CLOUD_CIRCUIT_CLOSED_EVENT` cuando venía `OPEN`/`HALF_OPEN`.
  2. `posFetch` + `304` huérfano sin caché → reintenta 1 vez sin `If-None-Match` (`cache: 'no-store'`) y devuelve `200` JSON válido (nunca escapa `304`).
  3. Invariantes `PosAppShell`: `304` con colas vacías limpia `lanConnected = false` y `phase = 'IDLE'`; `4xx` no baja `isOnline` ni abre circuito; `PRINCIPAL` con nube disponible y colas en `0` no cae a `runLanFallback`.
  4. `resolveSessionUsernameCascade`: respeta payload explícito; en replay multi-caja (`CAJA AUXILIAR 1 / JENIFER` con token de `CAJA PRINCIPAL`) prioriza `dbMatchedUsername` o slug `'jenifer'`; fallback final `'sistema_pos'`; jamás retorna `null`/`""`/`"null"`.
  5. Contrato estático en `app/api/pos/route.ts`: `ensureOutboxSessionReconciled` incluye `usuario_username` en `.from('libro_caja_sesiones').insert(...)`.

### Compuertas obligatorias (en orden)
```powershell
npx tsc --noEmit
npx vitest run tests/posSyncStateAndSessionUsernameFix.test.ts tests/posCloudPollingPolicy.test.ts tests/posCircuitBreakerAndOnlineRaces.test.ts tests/posSyncZeroQuarantine.test.ts tests/posLanSecondaryFallback.test.ts
npx vercel --prod --yes --scope elianapos
```

### Política de compilación Desktop (`.exe`)
- **Bug 2:** Queda 100% resuelto en producción con el redeploy único a Vercel (no requiere `.exe`).
- **Bug 1:** Queda resuelto en Web al instante tras Vercel; para la app nativa Windows (`src-tauri/dist/`) se ejecutará **`npm run pos:build` una única vez al final**, solo después de tu validación y confirmación explícita.

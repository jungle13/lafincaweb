# AUDITORÍA ARQUITECTÓNICA Y PLAN DE EJECUCIÓN — SINCRONIZACIÓN TRANSPARENTE, AUTO-REPARABLE Y UI SILENCIOSA PARA CAJERO

> **Proyecto:** ELIANA POS / La Finca  
> **Arquitectura:** Next.js 14.2.15 + Supabase PostgreSQL (RPCs ACID) + Tauri 2.0 (`LanStore :4545` + SQLite `eliana_pos_local.db`)  
> **Fecha de auditoría:** 2026-12-21  
> **Autor:** Arquitecto Principal (Carbon) → **Ejecutor objetivo:** Helium Medium  
> **Paquetes de Trabajo:** 3 paquetes atómicos (`WP-AUTO-01` .. `WP-AUTO-03`)

---

## 1. DIAGNÓSTICO FORENSE EXACTO (`archivo:línea`)

### 1.1 Prueba Técnica del Deadlock `11.8–11.98s vs 12.0s` (`signal timed out`), Inflación de Cola y Tormenta de Polling

1. **Colisión matemática entre `chunkSize = 25` y `timeoutMs = 12000`:**
   - **Cliente (`components/pos/PosAppShell.tsx:1625` y `1658-1669`):** `syncBidirectionalWithCloud` toma lotes fijos de `const chunkSize = 25` y envía `POST /api/pos` (`action: 'SYNC_OUTBOX_BATCH'`) con `timeoutMs: 12000` — idéntico al tope por defecto en `lib/posApiClient.ts:735` (`if (body.includes('"SYNC_OUTBOX_BATCH"')) return 12000`) aplicado vía `AbortSignal.timeout(effectiveTimeoutMs)` en `lib/posApiClient.ts:871`.
   - **Servidor (`app/api/pos/route.ts:5116-5280`):** `SYNC_OUTBOX_BATCH` itera secuencialmente sobre `ops.slice(0, 25)` (`route.ts:5117`), instanciando `new NextRequest(internalUrl, ...)` y ejecutando `await POST(subReq)` (`route.ts:5208-5213`) para cada operación **sin presupuesto de tiempo (time-budget)**. Cada sub-request realiza entre 2 y 5 viajes HTTPS a Supabase (verificación de caja/rol, `checkOutboxOrderAlreadyFinalized`, `validateGroupItemsServerPricing`, RPC/UPDATE y `recalcularTotalesOrden`), promediando **`~474–479 ms/op`**.
   - **Efecto exacto del bucle infinito:** `25 ops × ~475 ms = 11.816 ms – 11.981 ms`. El servidor `next-server` termina justo antes de los 12s y registra `POST /api/pos 200 in 11816ms..11981ms`, pero en el WebView de Tauri la suma de RTT + serialización JSON supera `12.000 ms` y dispara `TimeoutError: signal timed out`. El flujo cae en `catch (batchErr)` (`PosAppShell.tsx:1760-1769`), marca `networkBreak = true` con `ackedIds = []`, **jamás ejecuta `lanAckPendingOps` (`PosAppShell.tsx:1778-1780`)** ni persiste `idMap`, y `1.5s–4.0s` después (`lanDrainTimer` en `PosAppShell.tsx:1903-1915` y `reconnectTimer` en `PosAppShell.tsx:1894-1902`) reenvía exactamente las mismas 25 operaciones una y otra vez.

2. **Por qué 1 pedido de Menú del Día / Grupo Compuesto genera 5–7 operaciones en el Outbox:**
   - En `components/pos/PosAppShell.tsx:3121-3143` (`openCompoundProductInGroups`) + `3160-3202` (`handleSelectGroupOption`) + `3237-3249` (`handleFinalizeActiveGroup`) → `hooks/pos/usePosOrderMutations.ts:801-817` (`handleInsertarItemsGrupo`) y `887-980` (`handleActualizarItemGrupoOrden`), elegir la proteína inicial encola `1× ABRIR_O_AGREGAR_ORDEN` con `__GROUP_META__.status = 'EN_CONSTRUCCION'`, y cada clic de paso siguiente (Sopa, Principio, Acompañamiento, Bebida y cierre `'COMPLETO'`) encola un `ACTUALIZAR_ITEM_GRUPO_ORDEN` independiente sobre el mismo `(orden_id, item_id / group_instance_id)` antes siquiera de comandar o cobrar.

3. **Por qué `GET /api/pos?scope=live` (`800ms`) y `GET /api/pos/cajas` (`953ms`) compiten con el drenaje:**
   - Al iniciar `syncBidirectionalWithCloud`, tras pasar `/api/health`, `PosAppShell.tsx:1563` ejecuta `setIsOnline(true)` **antes** de drenar las 145 operaciones pendientes.
   - Con `isOnline === true`, el `setInterval` de `PosAppShell.tsx:1188-1205` (cada `3500ms` o `12000ms`), el listener `focus`/`visibilitychange` (`PosAppShell.tsx:1208-1220`) y `scheduleDebouncedLiveSync` (`usePosOrderMutations.ts:301`) disparan `fetchPosState('live')` **sin verificar `syncBidirectionalInFlightRef.current`**. Peor aún: cuando ese `GET /api/pos?scope=live` regresa tras `800ms` de consultas en Supabase, `PosAppShell.tsx:977-999` detecta `mustBlockCloud === true` y **descarta por completo la respuesta cloud** para volver a leer `lanGetState`.
   - En paralelo, el heartbeat de `PosAppShell.tsx:1926-1939` (y bootstrap en `hooks/pos/usePosShiftAndHardware.ts:660`) invoca `refreshTerminalCajas` (`GET /api/pos/cajas`, `953ms` en `usePosShiftAndHardware.ts:493`) sin pausarse mientras drena `SYNC_OUTBOX_BATCH`.

---

### 1.2 Por Qué Persistieron las 11 Cuarentenas Pese a `WP-SYNC-04` y Por Qué `ABRIR_TURNO_CAJA` (`seq 166`) Quedó Detrás de Ventas de su Propia Sesión

#### A. Persistencia de las 11 operaciones en `QUARANTINE`
1. **Falta de re-evaluación automática de `status = 'QUARANTINE'` en SQLite:**
   - En `src-tauri/src/local_db.rs:612-615`, `list_pending_outbox()` filtra estrictamente `WHERE status = 'PENDING'`. Las 11 filas que alcanzaron 5 rechazos (`PosAppShell.tsx:1710-1715` → `local_db.rs:562`) antes del parche quedaron congeladas con `status = 'QUARANTINE'`: `PosAppShell.tsx:1583` solo las lee para pintar el contador/banner rojo, nunca las reincorpora automáticamente al instalar una versión con nuevas reglas idempotentes.
2. **Cinco brechas residuales en `app/api/pos/route.ts` y `lib/posMultiTerminal.ts` que siguen devolviendo `4xx` incluso con `__from_outbox_batch === true`:**
   - **Brecha 1 — Regex incompleto para `"ya fue cerrada"` en `ABRIR_O_AGREGAR_ORDEN` (`app/api/pos/route.ts:1642` vs `1650` y `1082-1085`):** `isFinalizedOrderState` (`route.ts:1082-1085`) solo acepta `'FACTURADA'` o `'ANULADA'` (excluyendo `'DEVUELTA'`/`'CERRADA'`). Cuando `rpc_abrir_o_agregar_orden` lanza `"La orden POS-261219-01283 ya fue cerrada"`, la línea `1642` evalúa `/facturada|anulada/i.test(msg)` — **no incluye `cerrada` ni `devuelta`** — y cae en la línea `1650` (`/uuid|not found|no existe|cerrada|facturada|anulada/i`), devolviendo **`HTTP 422`** (evidencia exacta `#1..#3`).
   - **Brecha 2 — Doble bloqueo `403` y código duplicado en `ACTUALIZAR_ITEM_GRUPO_ORDEN` (`app/api/pos/route.ts:1010-1033`, `3414-3545` y bloque muerto duplicado en `3730-3854`):**
     - Primero, el guard de comandera (`route.ts:998-1033` + `lib/posMultiTerminal.ts:147-152`) se ejecuta **antes** de `fromOutboxBatchGlobal` (`route.ts:1081`): si la operación provino de comandera (`rol_terminal: 'COMANDERO'`) y el ítem ya pasó a `COMANDADO`/`ENTREGADO`/`ANULADO`, aborta de inmediato con **`HTTP 403`**.
     - Segundo, dentro de `ACTUALIZAR_ITEM_GRUPO_ORDEN` (`route.ts:3449-3479`), cuando `resolvePendingGroupItemForUpdate` (`lib/posMultiTerminal.ts:550-609`) devuelve `403` (`Solo se pueden modificar opciones de grupo en ítems con estado PENDIENTE`) o `404`, el bloque de rescate outbox (`route.ts:3459-3474`) solo busca por `item_id` exacto (ignorando `group_instance_id` cuando el ítem fue consolidado o recibió otro UUID) y solo contempla `COMANDADO` o `ANULADO`, omitiendo **`ENTREGADO`** (marcado desde KDS) y omitiendo `404` por ítem ya consolidado/eliminado (evidencia exacta `#4`).
   - **Brecha 3 — `409 ALREADY_INVOICED` previo en `FACTURAR_ORDEN` (`app/api/pos/route.ts:2250-2271`):** `evaluateCheckoutLock` (`lib/posMultiTerminal.ts:166-172`) rechaza con `ALREADY_INVOICED` cuando `ordCheck.estado === 'FACTURADA'`, y `route.ts:2259-2269` responde **`HTTP 409`** sin verificar `fromOutboxBatchGlobal`, antes de llegar a la idempotencia de `rpc_facturar_orden`.
   - **Brecha 4 — Mutaciones secundarias sobre orden finalizada sin short-circuit global:** Acciones como `ACTUALIZAR_ITEM_PRECIO_CANTIDAD`, `ACTUALIZAR_NOTA_ITEM`, `ACTUALIZAR_NOTA_ORDEN`, `CAMBIAR_CANAL_ORDEN`, `ASIGNAR_MESERO_ORDEN`, `ASIGNAR_CLIENTE_ORDEN`, `ACTUALIZAR_DATOS_DOMICILIO`, `DESPACHAR_DOMICILIO_CONTRAENTREGA`, `REGISTRAR_PAGO_PARCIAL` o `ACTUALIZAR_ESTADO_COCINA` no comparten un cortocircuito único al tope de `POST` para órdenes ya cerradas.
   - **Brecha 5 — Rechazo `400` en ventas/abonos a crédito offline históricos sin `cliente_id` (`app/api/pos/route.ts:2296-2326` y `3237-3242`):** En `FACTURAR_ORDEN`, `requiresStrictCreditClient` devuelve `400 CREDIT_REGISTERED_CLIENT_REQUIRED` incluso en `SYNC_OUTBOX_BATCH` si el cliente fue creado/cobrado en contingencia sin `cliente_id` activo en `pos_clientes`.

#### B. Causa exacta de `ABRIR_TURNO_CAJA` (`seq 166`) detrás de ventas (`seq 1..165`) de su propia sesión
1. **Reutilización de `sesion_id` existente con nuevo `off_op_seq` (`components/pos/PosAppShell.tsx:4065-4115` + `src-tauri/src/main.rs:3517-3575` y `6588`):**
   - Cuando `LanStore` ya conserva una sesión `ABIERTA` en `root["sesiones"]` (hidratada previamente por `lanSyncSnapshot` en `PosAppShell.tsx:1009` tras abrir online o tras un cambio de servidor/BD local), todas las ventas offline siguientes (`seq 1..165`) sellan `sesion_caja_id: sesionActiva.id` (`PosAppShell.tsx:1297`). Si posteriormente el cajero pasa por `PosShiftGateModal` en offline (re-login, reinicio o reconexión de terminal), `apply_abrir_turno_on_root` (`src-tauri/src/main.rs:3540-3570`) **reutiliza el `reused_id` de esa sesión `ABIERTA`** pero `apply_and_queue_action` (`main.rs:6588`) le asigna el consecutivo actual `seq = 166`.
2. **Sort roto al reincorporar cuarentenas (`src-tauri/src/main.rs:6481-6485`):**
   - `retry_quarantined_ops` ordena `pendingOps` leyendo `a.get("queuedAt").and_then(|v| v.as_str())`, pero `main.rs:8401` guarda `"queuedAt"` como entero `u64` (`serde_json::json!(ts as u64)`). `as_str()` devuelve siempre `None` (`""`), dejando `ABRIR_TURNO_CAJA` reincorporado al final del arreglo.
3. **Ausencia de priorización causal y auto-reconciliación FK de sesión:**
   - `sortOpsFifo` (`lib/posOutboxSyncEngine.ts:287-299`) ordena solo por `seq ASC` sin adelantar `ABRIR_TURNO_CAJA`/`CREAR_CLIENTE_POS`/`CREAR_INSUMO_RAPIDO_POS` antes de las operaciones que los referencian, y `app/api/pos/route.ts` no auto-reconcilia `sesion_caja_id` faltantes en `libro_caja_sesiones` antes de insertar en tablas con FK (`pos_ordenes`, `pos_orden_pagos`, `libro_caja_registros`, `pos_creditos_movimientos`).

---

### 1.3 Auditoría de Autonomía del Día Operativo, Tickets (`F5`) y Cierre de Caja X/Z (`Shift+F4`) 100% Sin Servidor

- **Módulos verificados 100% autónomos hoy (`0` llamadas de red obligatorias):**
  - **Ventas, Mesas (`F2`), Domicilios (`Shift+F2`), Comanderas LAN/APK, KDS, Entradas (`F7`) y Salidas (`F8`):** `executePosAction` (`PosAppShell.tsx:1388-1397`) enruta directo a `LanStore :4545` (`eliana_pos_local.db`) en `<5ms`; `PosCashFlowModal.tsx:333-342` usa catálogos locales (`local_insumos`) y solo refresca en background si `isOnline === true` y los props vinieran vacíos.
  - **Historial de Tickets (`F5`) y Reportes Térmicos (`PosSalesHistoryView.tsx` + `PosSalesPrintBuilderModal.tsx` + `lib/posSalesReportEngine.ts`):** Cero llamadas `fetch`/`posFetch`; reimpresiones, devoluciones, filtros y reportes `58mm`/`80mm` + PDF operan íntegramente sobre el estado de `LanStore`.
  - **Cartera y Abonos (`Shift+F5`, `PosCreditsPortfolioView.tsx` + `PosCheckoutModal.tsx`):** Cero llamadas directas a API; cargos a crédito y abonos multimétodo actualizan saldos y arqueo al instante en `LanStore::apply_abono_credito_on_root` (`src-tauri/src/main.rs:4160-4247`).
  - **Cálculo y Ejecución de Corte X / Z (`Shift+F4`, `PosCashCutView.tsx:347-405` + `src-tauri/src/main.rs:4515-4715`):** Calcula `efectivoEsperado` (`roundToColombianCash50`), medios electrónicos, propinas por mesero, bitácora monotónica y alertas `PENDIENTE_REVISION_ADMIN` 100% en local, **no exige `pendingOps === 0`** y exporta respaldo `.db/.csv` automático (`PosAppShell.tsx:6551-6553`).

- **3 Brechas Puntuales de Autonomía Detectadas para Cerrar en `WP-AUTO-02`:**
  1. **Espera innecesaria de `fetchPosState()` tras cerrar o abrir turno offline (`PosAppShell.tsx:6554` y `4139`):** Tras `executePosAction(tipo, ...)` en `onExecuteCierre` (`6541-6554`) y tras `onOpenShift` (`4139`), se ejecuta `await fetchPosState()` sin cortocircuitar cuando la operación ya se resolvió en `LanStore` (`res?.lan || res?.offline || !isOnline || lanConnected`). Si el servidor acaba de caer y el circuito aún no abrió, el botón de Cierre queda congelado hasta `4000ms` esperando timeout cloud antes de caer a `lanGetState`.
  2. **Idempotencia y fecha contable de `CIERRE_PARCIAL_TURNO` / `CIERRE_TOTAL_CAJA` al sincronizar en diferido (`app/api/pos/route.ts:2428-2472`):** Si durante un día 100% sin servidor hubo relevo `Turno #1 → Corte X → Turno #2 → Corte Z` y se reconecta al día siguiente (`D2`), `SYNC_OUTBOX_BATCH` debe: (a) respetar el orden causal `S1 -> CIERRE(S1) -> ABRIR(S2) -> CIERRE(S2)` sin violar `idx_libro_caja_sesiones_unica_abierta`, y (b) si `targetSesionId` en `libro_caja_sesiones` ya figura `CERRADA_PARCIAL`/`CERRADA_TOTAL`, responder `200 OK` idempotente sin error `400`.
  3. **Toasts técnicos visibles durante operación/reconexión (`PosAppShell.tsx:1354`, `1724-1727`, `1836-1841`):** Mensajes de `"enviada a cuarentena SQLite"` y `"operaciones LAN subidas al servidor"` exponen jerga de infraestructura al cajero.

---

## 2. PLAN COMPACTO Y ATÓMICO DE EJECUCIÓN (HELIUM MEDIUM — 3 PAQUETES)

---

### `WP-AUTO-01` — Motor Anti-Timeout, Compactación Segura de Cola, Priorización Causal y Pausa de Polling

#### Objetivo
Eliminar matemáticamente el bucle `11.9s vs 12.0s` (`signal timed out`), reducir hasta en 70% los viajes de red de Menú del Día / órdenes canceladas offline, garantizar orden causal de sesiones/maestros y silenciar el polling competitivo mientras se drena el outbox.

#### Archivos Exactos a Modificar
1. `app/api/pos/route.ts` (`SYNC_OUTBOX_BATCH`, líneas `5116-5280`)
2. `lib/posOutboxSyncEngine.ts` (motor puro de preparación, coalescencia y priorización causal)
3. `lib/posApiClient.ts` (`resolveDefaultPosFetchTimeoutMs`, líneas `725-743`)
4. `components/pos/PosAppShell.tsx` (`syncBidirectionalWithCloud`, `fetchPosState` timers y heartbeat `1188-1231`, `1615-1791`, `1926-1939`)
5. `hooks/pos/usePosOrderMutations.ts` (`scheduleDebouncedLiveSync` / guarda de sync en vuelo)
6. `src-tauri/src/main.rs` (`retry_quarantined_ops`, líneas `6481-6486`)
7. `tests/posOutboxAutoHealing.test.ts` (nueva suite unitaria pura para coalescencia, priorización causal y presupuesto de lote)

#### Especificación Técnica Quirúrgica
1. **Time-Budgeted Batching en Servidor (`app/api/pos/route.ts:5116-5280`):**
   - Registrar `const batchStartedAtMs = Date.now()` y definir `const BATCH_TIME_BUDGET_MS = 4500` (aceptando override opcional acotado `Math.min(6000, Math.max(2500, Number(body.time_budget_ms) || 4500))`).
   - Antes de despachar cada `rawOp` (después de procesar al menos **1 operación** para garantizar progreso monotónico incluso bajo cold-start de Supabase), evaluar `if (processedCount > 0 && Date.now() - batchStartedAtMs >= BATCH_TIME_BUDGET_MS) { budgetStopped = true; break; }`.
   - Devolver siempre **`200 OK`** con `{ success: true, ackedOpIds, failedOps, skippedOps, idMap, partialBatch: budgetStopped, deferredCount: ops.length - processedCount }`. Las operaciones no alcanzadas por presupuesto **no** se agregan a `failedOps` ni a `skippedOps`; quedan intactas en el cliente para el siguiente ciclo inmediato.
2. **Lotes Pequeños + Holgura Amplia en Cliente (`lib/posApiClient.ts` + `components/pos/PosAppShell.tsx`):**
   - En `lib/posApiClient.ts:735`, subir el timeout por defecto de `"SYNC_OUTBOX_BATCH"` de `12000` a **`25000`** ms.
   - En `lib/posOutboxSyncEngine.ts:310`, cambiar el default `chunkSize` de `25` a **`6`**.
   - En `components/pos/PosAppShell.tsx:1625` y `1667` (y `1805` en `localQueue`), fijar `const chunkSize = 6` y `timeoutMs: 25000`. (`6 ops × ~475ms ≈ 2.85s` vs tope servidor `4.5s` vs timeout cliente `25.0s` → margen > `5.5×`, imposible caer en `signal timed out`).
   - **Persistencia incremental por sub-lote (`PosAppShell.tsx:1671-1752`):** Dentro del `while`, apenas un sub-lote de 6 ops responde `200 OK`, persistir de inmediato `lanMergeIdMap` y `lanAckPendingOps(batchAcked)` **en cada iteración** (no esperar al final del `while`), garantizando avance irreversible aunque la red caiga en el lote siguiente.
3. **Coalescencia / Compactación Segura del Outbox (`lib/posOutboxSyncEngine.ts`):**
   - Crear función pura `compactAndPrioritizeOutboxOps(ops: OutboxOperation[]): { compactedOps: OutboxOperation[]; autoAckOpIds: string[] }`:
     - **Regla A — Coalescencia de `ACTUALIZAR_ITEM_GRUPO_ORDEN`:** Para una misma llave `(ordenKey, itemKeyOrGroupInstanceId)`, si existen múltiples `ACTUALIZAR_ITEM_GRUPO_ORDEN` sin que entre ellas medie una barrera de estado sobre esa orden (`ENVIAR_COMANDA`, `IMPRIMIR_PRECUENTA`, `REGISTRAR_PAGO_PARCIAL`, `FACTURAR_ORDEN`, `ANULAR_ITEM_ORDEN`, `ANULAR_ORDEN_COMPLETA`, `CONVERTIR_O_REVERTIR_GRUPO`), conservar únicamente la **última** versión (en la posición causal previa a la barrera) y enviar los `op_id` intermedios obsoletos a `autoAckOpIds`.
     - **Regla B — Colapso de orden nacida y anulada 100% en cola local sin efectos externos:** Si dentro de la misma cola pendiente existe el primer `ABRIR_O_AGREGAR_ORDEN` creador de `orden_id = X` y posteriormente `ANULAR_ORDEN_COMPLETA` sobre `X`, y **ninguna** operación de `X` en la cola es `ENVIAR_COMANDA`, `FACTURAR_ORDEN`, `REGISTRAR_PAGO_PARCIAL`, `DEVOLVER_*` ni anulación con `modo_autorizacion === 'CAJA_CON_AUDITORIA'` / `estado_comanda === 'COMANDADO'`, colapsar las mutaciones intermedias redundantes (`ACTUALIZAR_ITEM_GRUPO_ORDEN`, `ACTUALIZAR_NOTA_*`, `ACTUALIZAR_ITEM_PRECIO_CANTIDAD`) a `autoAckOpIds`, dejando solo apertura mínima + anulación (o auto-ACK completo si jamás tuvo comanda ni auditoría). *Invariante:* si hubo `ENVIAR_COMANDA` o auditoría antifraude, **jamás** eliminar la trazabilidad hacia `pos_auditoria_eventos` / merma Kardex.
   - En `PosAppShell.tsx`, confirmar inmediatamente `autoAckOpIds` vía `lanAckPendingOps` antes de iterar los chunks.
4. **Priorización Causal Segura de `ABRIR_TURNO_CAJA` y Maestros (`lib/posOutboxSyncEngine.ts` + `src-tauri/src/main.rs`):**
   - En `compactAndPrioritizeOutboxOps` (`lib/posOutboxSyncEngine.ts`):
     - Adelantar `CREAR_CLIENTE_POS` y `CREAR_INSUMO_RAPIDO_POS` justo antes de la primera operación en cola que dependa de su `cliente:<id>` o `insumo:<id>`.
     - Si una operación con `seq` menor referencia `sesion:<S>` y más adelante en la cola existe `ABRIR_TURNO_CAJA` para esa misma `sesion:<S>` (ej. caso real `seq 166`), mover `ABRIR_TURNO_CAJA(S)` **exactamente delante de la primera operación que referencia `sesion:<S>`** (respetando cualquier `CIERRE_PARCIAL_TURNO` de una sesión anterior `S_prev` para no violar `idx_libro_caja_sesiones_unica_abierta`).
   - En `src-tauri/src/main.rs:6481-6485` (`retry_quarantined_ops`), reemplazar el sort roto por `queuedAt.as_str()` por comparación numérica sobre `seq` (`as_i64` / `as_u64`), con fallback numérico a `queuedAt` (`as_u64`).
5. **Pausa de Polling Redundante Durante Drenaje (`components/pos/PosAppShell.tsx` + `hooks/pos/usePosOrderMutations.ts`):**
   - En `PosAppShell.tsx:1195-1203` (intervalo `live`), `1209-1213` (`focus`/`visibilitychange`), `1928-1935` (heartbeat `refreshTerminalCajas`) y en el callback `scheduleDebouncedLiveSync`: si `syncBidirectionalInFlightRef.current === true` o `Boolean(syncPromiseRef.current)`, **omitir** el disparo de `fetchPosState('live')` y `refreshTerminalCajas`, liberando 100% del ancho de banda y conexiones para terminar el drenaje en pocos segundos.

---

### `WP-AUTO-02` — Auto-Reconciliación Zero-Quarantine en `SYNC_OUTBOX_BATCH` y Autonomía Instantánea del Cierre X/Z

#### Objetivo
Garantizar que **ninguna venta, comanda, abono, salida o cierre legítimo cobrado/registrado en Caja Principal muera jamás en cuarentena**, auto-resolver las 11 cuarentenas históricas al actualizar sin intervención humana y eliminar cualquier espera de red en Cortes X/Z offline.

#### Archivos Exactos a Modificar
1. `app/api/pos/route.ts` (cortocircuito global `fromOutboxBatchGlobal`, `ABRIR_O_AGREGAR_ORDEN`, `ACTUALIZAR_ITEM_GRUPO_ORDEN` + eliminación del duplicado `3730-3854`, `FACTURAR_ORDEN`, `REGISTRAR_ABONO_CREDITO`, `CIERRE_PARCIAL_TURNO`/`CIERRE_TOTAL_CAJA`, helper `ensureOutboxSessionReconciled`)
2. `lib/posMultiTerminal.ts` (`resolvePendingGroupItemForUpdate` — retornar metadato `existingNonPendingState` cuando el ítem existe en `COMANDADO`/`ENTREGADO`/`ANULADO`)
3. `src-tauri/src/local_db.rs` + `src-tauri/src/main.rs` (migración/auto-requeue idempotente `requeue_historical_quarantine_once("autoheal_v1")` al abrir `LanStore`)
4. `components/pos/PosAppShell.tsx` (auto-heal al reconectar, eliminación de cuarentena prematura en errores auto-reconciliables y fast-path `0ms` en `onExecuteCierre` / `onOpenShift` offline)
5. `tests/posSyncZeroQuarantine.test.ts` (pruebas unitarias y de contrato para las 4 reglas de auto-reconciliación y cierres offline)

#### Especificación Técnica Quirúrgica
1. **Regla 1 — Idempotencia Total sobre Órdenes e Ítems Finalizados (`app/api/pos/route.ts` + `lib/posMultiTerminal.ts`):**
   - Mover `const fromOutboxBatchGlobal = body.__from_outbox_batch === true;` **antes** del bloque `if (isComanderoReq)` (`route.ts:998`).
   - Ampliar `isFinalizedOrderState(estado)` (`route.ts:1082-1085`) a `FACTURADA`, `ANULADA`, `DEVUELTA` y `CERRADA`.
   - **Guardia global temprana para mutaciones de orden en Outbox:** Si `fromOutboxBatchGlobal === true` y `action` pertenece al conjunto de mutaciones pre-cierre/cierre de orden (`ABRIR_O_AGREGAR_ORDEN`, `ACTUALIZAR_ITEM_GRUPO_ORDEN`, `ACTUALIZAR_ITEM_PRECIO_CANTIDAD`, `ACTUALIZAR_NOTA_ITEM`, `ACTUALIZAR_NOTA_ORDEN`, `ANULAR_ITEM_ORDEN`, `ENVIAR_COMANDA`, `IMPRIMIR_PRECUENTA`, `CAMBIAR_CANAL_ORDEN`, `ASIGNAR_MESERO_ORDEN`, `ASIGNAR_CLIENTE_ORDEN`, `ASIGNAR_DOMICILIARIO_ORDEN`, `ACTUALIZAR_DATOS_DOMICILIO`, `ACTUALIZAR_ESTADO_DOMICILIO`, `DESPACHAR_DOMICILIO_CONTRAENTREGA`, `REGISTRAR_PAGO_PARCIAL`, `ELIMINAR_PAGO_PARCIAL`, `ACTUALIZAR_ESTADO_COCINA`, `APLICAR_RECARGO_MENU_DIA`, `CONVERTIR_O_REVERTIR_GRUPO`, `FACTURAR_ORDEN`, `ANULAR_ORDEN_COMPLETA`), consultar `pos_ordenes` por `body.orden_id`:
     - Si la orden ya está en `isFinalizedOrderState(ord.estado)`:
       - Para `FACTURAR_ORDEN` sobre orden ya `FACTURADA`: anexar `[REF-OFFLINE: ...]` si faltaba, liberar `pos_mesas` si aplica y responder **`200 OK` `{ success: true, idempotent: true, alreadySynced: true, alreadyInvoiced: true, orden: ord }`**.
       - Para todas las demás acciones tardías/duplicadas sobre esa orden: responder **`200 OK` `{ success: true, idempotent: true, alreadySynced: true, orden: ord, orden_id: ord.id }`**.
   - En `ABRIR_O_AGREGAR_ORDEN` (`route.ts:1642`), ampliar el regex de rescate RPC a `/cerrada|facturada|anulada|devuelta/i.test(msg)` devolviendo `200 OK { success: true, idempotent: true, alreadySynced: true }`.
   - En `ACTUALIZAR_ITEM_GRUPO_ORDEN` (`route.ts:3414-3545`):
     - **Eliminar** el bloque duplicado inalcanzable de las líneas `3730-3854`.
     - En `lib/posMultiTerminal.ts:550-609` (`resolvePendingGroupItemForUpdate`), incluir también búsqueda sin `.neq('estado_comanda', 'ANULADO')` como diagnóstico secundario para distinguir ítem en estado `COMANDADO` / `ENTREGADO` / `ANULADO` vs inexistente.
     - Si `fromOutboxBatchGlobal === true` y `itemLookup.ok === false` (ya sea `403` porque el ítem está `COMANDADO`/`ENTREGADO`/`ANULADO`, o `404` porque el ítem fue consolidado/reemplazado), responder **`200 OK` `{ success: true, idempotent: true, alreadySynced: true, orden_id: String(orden_id) }`** (manteniendo `403`/`404` intactos en llamadas online interactivas).
   - En `FACTURAR_ORDEN` (`route.ts:2256-2271`), si `fromOutboxBatchGlobal === true` e `evaluateCheckoutLock` retorna `ORDER_LOCKED_BY_OTHER_CAJA` sobre un candado efímero de 90s para una venta ya cobrada offline, ignorar el lease efímero y permitir que `rpc_facturar_orden` procese la factura real.

2. **Regla 2 — Resolución Automática de Cliente en Créditos y Abonos Offline (`app/api/pos/route.ts:2284-2327` y `3187-3243`):**
   - **Solo cuando `fromOutboxBatchGlobal === true`** (manteniendo intacta la validación estricta `400 CREDIT_REGISTERED_CLIENT_REQUIRED` en `F12` interactivo online):
     - Crear helper `resolveOrCreateContingencyCreditClient(supabase, { clienteId, nombre, telefono, direccion })`:
       1. Si `clienteId` existe en `pos_clientes`, retornarlo (incluso si `activo === false`, sin bloquear una venta ya entregada).
       2. Buscar en `pos_clientes` por `telefono_normalizado` (>= 7 dígitos) o por `nombre` normalizado case-insensitive.
       3. Si no existe, crear automáticamente en `pos_clientes` el registro activo usando los datos disponibles (`nombre || "Cliente Crédito Offline"`, `telefono` o teléfono sintético único determinístico para contingencia `0000000000` / `OFFLINE-CREDITO`, `etiqueta: 'CONTINGENCIA_OFFLINE'`).
     - Usar este helper tanto en `FACTURAR_ORDEN` (cuando `requiresStrictCreditClient && fromOutboxBatchGlobal`) como en `REGISTRAR_ABONO_CREDITO` (cuando `fromOutboxBatchGlobal` y falte `cliente_id` o `cliente_nombre`), garantizando **cero pérdida de ventas o abonos en el arqueo**.

3. **Regla 3 — Reconciliación Automática de `sesion_caja_id` Faltante e Idempotencia de Cierres X/Z (`app/api/pos/route.ts`):**
   - Crear helper `ensureOutboxSessionReconciled(supabase, body, { cajaNombre, cajeroNombre, todayStr })` invocado en `SYNC_OUTBOX_BATCH` (o en acciones que escriben `sesion_caja_id`/`sesion_id`) cuando `fromOutboxBatchGlobal === true` y venga un UUID v4 en `sesion_caja_id` / `sesion_id`:
     - Si el UUID ya existe en `libro_caja_sesiones`, continuar.
     - Si **no existe** en `libro_caja_sesiones`: buscar si existe sesión de esa misma `caja_id`/`caja_nombre` en `fecha` (`ABIERTA`, o si la operación es histórica/cerrada, crear la fila de sesión reconciliada con ese UUID v4 o remapear en `idMap` a la sesión abierta vigente del mismo turno/cajero) para impedir cualquier error FK `23503`.
   - En `CIERRE_PARCIAL_TURNO` / `CIERRE_TOTAL_CAJA` (`route.ts:2428-2472`):
     - Si `fromOutboxBatchGlobal === true` y `targetSesionId` ya existe con `estado` en `('CERRADA_PARCIAL', 'CERRADA_TOTAL')`, responder **`200 OK` `{ success: true, idempotent: true, alreadyClosed: true }`** (promoviendo a `CERRADA_TOTAL` si el cierre entrante era `CIERRE_TOTAL_CAJA` sobre una `CERRADA_PARCIAL`).

4. **Regla 4 — Auto-Limpieza de las 11 Cuarentenas Históricas al Arrancar Nueva Versión (`src-tauri/src/local_db.rs` + `src-tauri/src/main.rs` + `PosAppShell.tsx`):**
   - En `LocalPosDb` (`src-tauri/src/local_db.rs`), agregar `auto_requeue_quarantine_for_version(&self, heal_tag: &str) -> usize`: usando `kv_snapshot` (`key = 'sync_autoheal_version'`), si el valor guardado es distinto de `"wp_auto_v1"`, ejecutar en una transacción `UPDATE sync_outbox SET status = 'PENDING', retries = 0, next_retry_ms = 0, quarantined_at_ms = NULL WHERE status = 'QUARANTINE'` y guardar `'wp_auto_v1'`, sincronizando `root["quarantinedOps"]` → `root["pendingOps"]` al inicializar `LanStore::new` (`src-tauri/src/main.rs`).
   - Como respaldo adicional para sesiones ya abiertas sin reiniciar Tauri: en `PosAppShell.tsx` (`syncBidirectionalWithCloud`), si `qInfo.count > 0` y `localStorage.getItem('eliana_autoheal_quarantine_v1') !== 'done'`, invocar una vez automáticamente `lanRetryQuarantinedOps(cur.effectiveLanHost)` y marcar `'done'`, de modo que las **11 operaciones actuales en cuarentena se drenen y limpien solas con `200 OK`** en el primer ciclo de conexión.

5. **Fast-Path `0ms` en Cierre de Caja X/Z y Apertura de Turno Offline (`components/pos/PosAppShell.tsx:4138-4140` y `6551-6556`):**
   - En `onExecuteCierre` (`PosAppShell.tsx:6551-6555`) y `onOpenShift` (`PosAppShell.tsx:4138-4140`), si `res?.lan || res?.offline || !isOnline || lanConnected || getPosCloudCircuitState().isOpen`, hidratar estado local inmediatamente con `lanGetState(effectiveLanHost, cajaNombre)` → `applyPosPayload(..., { persistSnapshot: true, scope: 'lan' })` en **`0ms`** sin bloquear la UI esperando `await fetchPosState()` contra un servidor apagado.

---

### `WP-AUTO-03` — Rediseño Silencioso de la UI del Cajero, Reubicación Admin del Inspector, Suite Completa y Cierre

#### Objetivo
Retirar el 100% del ruido técnico (*"Cuarentena"*, *"SQLite"*, *"payload preservado"*, *"Error Sync"*, *"Offline LAN (N pend.)"*, *"HTTP 422/403"*, *"signal timed out"*) de la interfaz del cajero, dejando un indicador sereno de 3 estados y trasladando el diagnóstico técnico exclusivamente a **Configuración Terminal → Soporte y Diagnóstico (solo Admin)** + atajo oculto `Ctrl+Shift+Alt+D`.

#### Archivos Exactos a Modificar
1. `lib/posSyncDiagnostics.ts` (nuevo resolver sereno de 3 estados `resolveCashierSyncIndicatorState`)
2. `components/pos/PosAppShell.tsx` (barra superior móvil/desktop, eliminación del banner rojo y toasts técnicos, atajo oculto `Ctrl+Shift+Alt+D`, paso de props de diagnóstico a `PosTerminalSettingsModal`)
3. `components/pos/PosTerminalSettingsModal.tsx` (nueva pestaña `4. Soporte y Diagnóstico` visible únicamente para rol Admin/Gestor/SuperAdmin)
4. `tests/posCashierSilentSyncUi.test.ts` (pruebas unitarias de los 3 estados serenos, ausencia de vocabulario técnico prohibido y control RBAC de la pestaña de soporte)
5. `docs/PROJECT_CONTEXT.md` (actualización concisa < 350 líneas con la arquitectura `WP-AUTO-01..03`)

#### Especificación Técnica Quirúrgica
1. **Indicador Minimalista de 3 Estados Serenos (`lib/posSyncDiagnostics.ts` + `components/pos/PosAppShell.tsx`):**
   - Definir `PosCashierSyncIndicatorVariant = 'ONLINE' | 'SYNCING' | 'LOCAL'` y función pura `resolveCashierSyncIndicatorState({ isOnline, circuitOpen, isActivelySyncing })`:
     - **`SYNCING`** (cuando `isOnline && !circuitOpen && isActivelySyncing`): punto azul discreto (`bg-blue-500`), etiqueta **`Sincronizando`**, tooltip `"Actualizando datos en segundo plano. Puedes seguir operando con normalidad."` (sin fracciones `current/total` ni conteos pendientes).
     - **`ONLINE`** (cuando `isOnline && !circuitOpen && !isActivelySyncing`): punto verde (`bg-emerald-500`), etiqueta **`En línea`**, tooltip `"Conectado y operando con normalidad."`.
     - **`LOCAL`** (cuando `!isOnline || circuitOpen`): punto ámbar/gris sereno (`bg-amber-400`), etiqueta **`Modo local`**, tooltip exacto: **`"Trabajando en Caja Principal. Todas tus ventas y cierres están seguros."`**.
   - **Prohibición estricta en UI del cajero:** En `PosAppShell.tsx:4231-4272` (móvil) y `4392-4446` (escritorio), renderizar el indicador como contenedor informativo (`<div>`, `cursor-default`), **sin `onClick={() => setShowSyncInspector(true)}`** y sin mostrar jamás las palabras `"Cuarentena"`, `"SQLite"`, `"payload preservado"`, `"Error Sync"`, `"Offline LAN"`, `"HTTP 422/403"` ni `"signal timed out"`.
2. **Eliminación de Banners Rojos y Toasts Técnicos (`components/pos/PosAppShell.tsx`):**
   - Eliminar el bloque completo del banner rojo/ámbar bajo el header (`PosAppShell.tsx:4738-4782`).
   - Eliminar los `notify('err', '...cuarentena SQLite...')` (`PosAppShell.tsx:1724-1727`), `notify('ok', 'Sincronización completada (... operaciones LAN...)')` (`1836-1841`) y `notify('ok', 'Guardado en respaldo local...')` (`1354`), haciendo la conmutación y la sincronización 100% silenciosas para el cajero.
3. **Reubicación Exclusiva para Admin / Soporte (`components/pos/PosTerminalSettingsModal.tsx` + `PosAppShell.tsx`):**
   - En `PosTerminalSettingsModal.tsx`, recibir props opcionales `{ canAccessSupportDiagnostics?: boolean; onOpenSyncInspector?: () => void; pendingSyncCount?: number; quarantinedCount?: number }`.
   - Renderizar la pestaña **`4. Soporte y Diagnóstico`** **únicamente si `canAccessSupportDiagnostics === true`** (`user.role === 'ADMIN' || user.role === 'GESTOR' || user.permissions?.acceso_admin_total === true || SUPER_ADMIN_USERNAMES`). Dentro de ella concentrar: estado de `eliana_pos_local.db`, exportación manual de respaldo `.db / .csv` y botón **"Abrir Inspector Avanzado de Sincronización"** (que abre `PosSyncInspectorDrawer` en `z-[10100]`).
   - En `PosAppShell.tsx`, registrar listener global de teclado para **`Ctrl + Shift + Alt + D`** (`e.ctrlKey && e.shiftKey && e.altKey && e.code === 'KeyD'`) que alterna `setShowSyncInspector((prev) => !prev)` para soporte técnico en sitio.
4. **Verificación de Invariantes Obligatorios y Suite de Cierre:**
   - Auditar **`0` imports `next/*`** en `lib/*`, `hooks/pos/*`, `components/pos/*`, `components/comandero/*` y `components/admin-pos/AdminDispositivosCocinaTab.tsx`.
   - Verificar que todos los tests residan en `tests/` (`0` archivos en `__tests__/`).
   - Ejecutar y dejar en verde:
     1. `npm run typecheck` (`tsc --noEmit`)
     2. `npm run test:unit` (`vitest run`)
     3. `cargo test --manifest-path src-tauri/Cargo.toml`
     4. Los 3 builds de producción (`npm run build`, `npm run desktop:build:ui` / Vite desktop y `npm run comandero:build` / Vite comandero).
   - Actualizar `docs/PROJECT_CONTEXT.md` manteniéndolo por debajo de 350 líneas.

---

## 3. MATRIZ DE RIESGOS E INVARIANTES PROTEGIDOS

| Invariante / Flujo | Garantía de No-Regresión en `WP-AUTO-01..03` |
| --- | --- |
| **Tributaria e Impoconsumo (`8%` / `0%`) y Redondeo `$50 COP`** | Intactos: `lib/impoconsumoCalculator.ts`, `rpc_facturar_orden` y `rpc_calcular_cierre_caja` no cambian su matemática fiscal ni contable. |
| **Crédito estricto en `F12` Online (`WP-F4-06`)** | Intacto: la auto-creación/resolución de cliente de contingencia aplica **exclusivamente** cuando `body.__from_outbox_batch === true`. En vivo (`F12`), cobrar a crédito sin cliente activo sigue exigiendo selección obligatoria. |
| **Turno único `ABIERTA` por caja (`WP-F4-01`)** | Intacto: `ABRIR_TURNO_CAJA(S)` solo se adelanta frente a operaciones de su mismo `sesion_id = S`, jamás por encima del `CIERRE_PARCIAL_TURNO` de un turno previo `S_prev`. |
| **Auditoría antifraude inmutable (`WP-F3-06`)** | Intacta: órdenes con ítems `COMANDADO` o anulaciones `CAJA_CON_AUDITORIA` jamás se colapsan en el outbox; siempre preservan merma Kardex y `PENDIENTE_REVISION_ADMIN`. |
| **Portabilidad Vite Desktop / APK Comandero** | Intacta: todos los módulos nuevos/editados en `lib/`, `hooks/pos/` y `components/pos/` mantienen **cero imports `next/*`**. |

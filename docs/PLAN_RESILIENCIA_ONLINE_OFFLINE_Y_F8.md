# PLAN MAESTRO DE RESILIENCIA ONLINE / OFFLINE Y PARIDAD TOTAL EN `F8 — SALIDAS`

> **Proyecto:** ELIANA POS / La Finca  
> **Arquitectura y Auditoría:** Antigravity Carbon → Ejecución Atómica por **Helium Medium**  
> **Fecha de auditoría:** 2026-12-20  
> **Referencia base:** `docs/PROJECT_CONTEXT.md` (sobre invariantes cerrados `WP-OFF-01..07`, `WP-F3-01..09` y `WP-F4-01..08`)

---

## 1. Diagnóstico con Evidencia Exacta (`archivo:línea` + `SELECT` en Supabase)

### 1.1 Evidencia Real en Base de Datos (`SELECT` vía Supabase MCP)

Consultas de solo lectura ejecutadas contra PostgreSQL (`public`):

- **Volumen real de catálogos requeridos por `F8`:**
  - `catalogo_insumos` (`WHERE activo = true`): **452 insumos activos** (`id`, `codigo`, `nombre`, `nombre_normalizado`, `categoria`, `categoria_contable_id`, `subcategoria_id`, `subcategoria_concepto`, `unidad_medida`, `medida_sistema`, `presentacion_compra`, `unidades_por_presentacion`, `tipo_control_inventario`, `costo_unitario_base`, `costo_unitario_kg`, `ultimo_costo_compra`).
  - `libro_caja_usuarios` (`WHERE activo = true`): **17 empleados activos** distribuidos en **6 cargos reales** (`cargo_area`): `Administración` (4), `Bodega` (1), `Cocinero` (1), `Domiciliario` (4), `Servicio` (6), `Vigilante` (1).
  - `subcategorias JOIN categorias_principales` (`WHERE s.activa = true AND s.visible_en_pos = true`): **24 subcategorías POS activas** distribuidas en los 4 grupos: `GASTOS` (6), `INSUMOS_COSTOS` (11), `PAGO_TURNO` (4), `PRESTAMOS_VALES` (3).
  - `contabilidad_categorias` (`WHERE activa = true AND aplica_pos_caja_menor = true`): **26 categorías contables de caja menor** (`COSTO_DIRECTO`: 8, `CUENTA_POR_COBRAR`: 3, `GASTO_ADMINISTRATIVO`: 7, `GASTO_OPERATIVO`: 8).
- **Índices únicos críticos verificados en `pg_indexes`:**
  - `catalogo_insumos`: `catalogo_insumos_pkey (id)`, `catalogo_insumos_codigo_key (codigo)`, `uq_catalogo_insumos_nombre_norm_activo (nombre_normalizado) WHERE activo = true AND nombre_normalizado IS NOT NULL`.
  - `libro_caja_registros`: `uq_libro_caja_reg_idem (idempotency_key) WHERE idempotency_key IS NOT NULL`, `uq_libro_caja_recibo_consecutivo (soporte_factura) WHERE soporte_factura IS NOT NULL AND soporte_factura LIKE 'RC-%'`.
  - `kardex_movimientos`: `kardex_movimientos_idempotency_key_key (idempotency_key)`.
- **Verificación de invariante `next/*`:** `0` imports `next/*` encontrados en `lib/*`, `hooks/pos/*`, `components/pos/*` y `components/comandero/*`.
- **Nota estructural sobre hooks:** No existe aún un archivo `hooks/pos/usePosSyncAndOutbox.ts`; toda la orquestación de `fetchPosState`, `executePosAction` y `syncBidirectionalWithCloud` reside actualmente embebida en `components/pos/PosAppShell.tsx:777-1492`.

---

### 1.2 Tabla de Auditoría de `F8 — Salida con Recibo de Caja`

| Subsistema F8 | Evidencia Exacta (`archivo:línea`) | Fallo / Brecha Detectada | Impacto Operativo |
| :--- | :--- | :--- | :--- |
| **Hidratación de catálogos (`Costo / Insumo`, `Turno`, `Préstamo`, `Gasto`)** | `components/pos/PosCashFlowModal.tsx:195-249` · `app/api/pos/route.ts:218-264, 377-482, 841-882` · `components/pos/PosAppShell.tsx:6389-6402` | `PosCashFlowModal` depende exclusivamente de `posFetch('/api/pos?scope=salidas_catalog')` al abrir el modal y de `localStorage['eliana_pos_salidas_catalog_v1']`. `GET /api/pos?scope=full` **no incluye** `insumos` (452), `subcategoriasPos` (24), `categoriasContables` (26; incluso en `route.ts:261` se devuelve `[]` hardcoded) ni `conceptosGastoRecientes`. Además, aunque `PosAppShell` ya tiene `operarios` (17 empleados), **no los pasa por props** al modal. | Si la Caja Principal o Secundaria inicia sin internet, limpia caché o nunca abrió `F8` estando online, `insumos`, `empleados` y `subcategoriasPos` quedan vacíos (`[]`). |
| **Persistencia SQLite y `LanStore :4545`** | `src-tauri/src/local_db.rs:54-138, 163-328` · `src-tauri/src/main.rs:774-786, 877-901` | `local_db.rs` no posee tabla `local_insumos` (a diferencia de `local_clientes` de `WP-F4-04`) y `local_movimientos_caja` (`local_db.rs:90`) nunca se escribe. `LanStore::write_state` (`main.rs:877-894`) no preserva `insumos`, `subcategoriasPos`, `categoriasContables` ni `conceptosGastoRecientes` cuando llega un `scope=live`, ni `lite_mode` (`main.rs:776-785`) los filtra para comanderas. | Tras reiniciar el PC sin internet o conmutar una Caja Secundaria a `:4545`, `GET /lan/state` no entrega catálogos de `F8`. |
| **Cargo inicial y filtro de personal (`Turno` / `Préstamo`)** | `components/pos/PosCashFlowModal.tsx:146, 269-284, 1515-1518` | `cargoSeleccionado` inicia hardcoded en `'Personal Cocina'`, valor que **no existe** entre los 6 `cargo_area` reales de `libro_caja_usuarios` (`Administración`, `Bodega`, `Cocinero`, `Domiciliario`, `Servicio`, `Vigilante`). Sin empleados cargados offline, renderiza `"No hay usuarios asignados a Personal Cocina."` sin tabs de cargos. | UX rota offline y ningún tab de cargo seleccionado visualmente al entrar online a `Turno / Nómina` o `Préstamo / Anticipo`. |
| **Creación de insumo nuevo offline (`CREAR_INSUMO_RAPIDO_POS` y escritura libre)** | `components/pos/PosCashFlowModal.tsx:332-355, 373-388, 500-515` · `src-tauri/src/main.rs:6150-7965` · `app/api/pos/route.ts:2393-2441, 4845-4926` | 1) `LanStore::apply_and_queue_action` **no tiene handler** para `CREAR_INSUMO_RAPIDO_POS`: encola la op pero no devuelve `res.insumo`, dejando el mini-formulario sin seleccionar el insumo ni insertarlo en `insumos`. 2) `route.ts:2393` no acepta UUID v4 canónico del cliente ni captura colisión `23505` de `uq_catalogo_insumos_nombre_norm_activo`. 3) `SYNC_OUTBOX_BATCH` no remapea `insumo_id` ni `items_detalle[].insumo_id` en `idMap`. 4) El submit directo con `Enter` (`:507-514`) omite `factorPres` (`presentacion_compra`) que sí aplica `+ Otro` (`:373-387`). | Imposible crear y usar un insumo rápido offline; riesgo de rechazo `4xx`/500 o pérdida de vínculo con Kardex al sincronizar compras multi-ítem con productos nuevos. |
| **Impresión, cajón RJ11 y PDF de Recibo de Caja (`RC-OFF-...`)** | `src-tauri/src/main.rs:3662-3673` · `components/pos/PosCashFlowModal.tsx:595-616` · `lib/posHardwareBridge.ts:1046-1083` | 1) `apply_movimiento_efectivo_on_root` (`main.rs:3662`) devuelve `recibo` con `RC-OFF-AAMMDD-NNNN`, pero **omite `cantidad`, `unidadMedida`, `costoUnitario` e `itemsDetalle`**, perdiendo el detalle multi-ítem en el ticket térmico y en el PDF archivado en `Impresiones_POS/<YYYY-MM-DD>/Cierres_y_Tickets/`. 2) `PosCashFlowModal.tsx:595` hace `await onCompleted()` (`fetchPosState()`) **antes** de abrir el cajón RJ11 e imprimir (`:601-602`). | Ticket/PDF de `F8` offline sale truncado sin desglose de insumos; si la red cae justo tras el POST, el cajón RJ11 y la impresora se bloquean hasta `8s` esperando `fetchPosState()`. |
| **Reconciliación `MOVIMIENTO_EFECTIVO_CAJA` en `SYNC_OUTBOX_BATCH`** | `app/api/pos/route.ts:2447-2461, 2659-2681, 2683-2735` | 1) **Pérdida silenciosa por ventana de 15s (`:2660-2681`):** deduplica por `(fecha, caja_nombre, valor_pagado, concepto)` con `created_at >= now - 15s` **aun cuando viene `idempotency_key` distinto en `SYNC_OUTBOX_BATCH`**, descartando 2 salidas offline legítimas de igual concepto/valor subidas en el mismo lote. 2) **Sin trazabilidad `RC-OFF`:** asigna nuevo `RC-xxxxx` pero no anexa `[REF-OFFLINE: RC-OFF-...]` en `concepto`. 3) **Descarte de presentación (`:2452-2460`):** el mapeo de `itemsDetalle` borra `presentacion_compra` y `unidades_por_presentacion`. | Dos salidas iguales offline en el mismo turno pierden un registro contable en `libro_caja_registros`; se pierde el cruce de auditoría con el recibo físico `RC-OFF-...` firmado. |

---

### 1.3 Tabla de Auditoría Integral del Resto del Aplicativo (Fetches Online-Only, Caída Abrupta, Reconexión y Carreras Online)

| Módulo / Frente | Evidencia Exacta (`archivo:línea`) | Hallazgo Técnico | Estrategia |
| :--- | :--- | :--- | :--- |
| **Domicilios (`Shift+F2`) / Ventas (`F1`)** | `components/pos/PosAppShell.tsx:2135, 2166` | `posFetch('/api/admin-pos/clientes')` al abrir modal de domicilio y en cada búsqueda telefónica `>= 7` dígitos. Ruta `/api/admin-pos/*` da `403` a rol `OPERATIVO_POS` (RBAC) y espera `8s` de timeout con Wi-Fi activo y servidor caído, pese a que `clientesDomicilioCache` ya está hidratado desde `pos_clientes` / `local_clientes` (`WP-F4-04`). | **(A) Must-work Offline:** Eliminar ambos `posFetch` a `/api/admin-pos/clientes`; operar 100% sobre `clientesDomicilioCache` + `CREAR_CLIENTE_POS`. |
| **Apertura de Turno (`PosShiftGateModal`)** | `components/pos/PosAppShell.tsx:3570-3595, 3616-3617` | `posFetch('/api/pos', { action: 'ABRIR_TURNO_CAJA', timeoutMs: 8000 })` ignora `!isOnline \|\| lanConnected`, esperando `8s` cuando el servidor está caído con Wi-Fi activo, seguido de `await refreshTerminalCajas` + `await fetchPosState()` bloqueantes. Si el servidor devuelve HTTP `500` JSON, no entra al `catch` offline. | **(A) Must-work Offline:** Respetar circuit breaker / fast-path `LanStore`, tratar `5xx`/HTML como caída de servidor y desacoplar `refreshTerminalCajas` post-apertura. |
| **Productos / Inventario (`F3`)** | `components/pos/PosProductsModule.tsx:69` | `fetch('/api/catalogo', { cache: 'no-store' })` usa `fetch` nativo sin `posFetch` (rompe URL base en Tauri Desktop `tauri://localhost`), sin timeout y sin fallback local. | **(A) Must-work Offline:** Eliminar `fetch('/api/catalogo')` y alimentar `kardexInsumos` desde `insumos` del snapshot `scope=full` + `LanStore`. |
| **KDS Cocina integrada (`COCINA`)** | `components/pos/PosAppShell.tsx:5674` · `app/api/pos/kds/route.ts:56-97` | `posFetch('/api/pos/kds', { method: 'POST' })` directo sin pasar por `executePosAction` ni `LanStore :4545`. Falla offline y pierde el cambio de `estado_cocina` en el siguiente pull LAN. | **(A) Must-work Offline:** Enrutar mediante `executePosAction('ACTUALIZAR_ESTADO_COCINA', ...)` con soporte en `LanStore`, `app/api/pos/route.ts` y `SYNC_OUTBOX_BATCH`. |
| **Comandero Android — Mis Movimientos** | `components/comandero/ComanderoMyMovementsModal.tsx:193-256` | Siempre intenta `fetch('/api/pos/mis-movimientos')` (`2500ms`) salvo `preferLocalOnly`, introduciendo `2.5s` de espera cuando la comandera opera en LAN sin internet WAN. | **(A) Must-work Offline:** Activar fast-path local inmediato cuando el transporte de la comandera esté en modo `LAN` sin nube o circuit breaker abierto. |
| **Admin Menú del Día y Grupos (`F1`/`F3`)** | `components/pos/PosMenuDelDiaAdminModal.tsx:289, 334, 377, 421, 491` | `posFetch('/api/pos')` directo para edición estructural de grupos (`CONVERTIR_O_REVERTIR_GRUPO`, `GUARDAR_GRUPO_CONFIGURABLE`) con `timeoutMs: 8000` sin aviso preventivo offline (la venta de grupos sí es 100% offline). | **(B) Degradación elegante:** Timeout `4000ms`, detección de modo offline con banner claro en el modal sin perder el borrador en memoria ni colgar UI. |
| **Pedidos CRM (`F9`)** | `components/pos/PosCrmOrdersModule.tsx:58-170` · `components/pos/PosAppShell.tsx:5828` | Visualiza `pedidosCrm` del último snapshot, pero `TOMAR_PEDIDO_CRM_EN_CAJA` requiere RPC cloud (`rpc_tomar_pedido_crm_en_caja`) sin handler en `LanStore`. | **(B) Degradación elegante:** Mostrar badge explícito de estado offline en `PosCrmOrdersModule`, deshabilitar `Tomar Pedido` con mensaje claro mientras no haya nube y refrescar al reconectar. |
| **Configuración / Vinculación / Monitoreo** | `PosAppShell.tsx:625` · `PosTerminalSettingsModal.tsx:87, 154, 197, 871` · `PosFirstTimeTerminalWizard.tsx:79, 187` · `usePosShiftAndHardware.ts:445` · `PosMonitoringDashboard.tsx:105, 136` · `posPeripheralManager.ts:318` | Llamadas administrativas/heartbeat a `/api/empresa`, `/api/pos/cajas`, `/api/admin-pos/dispositivos` y `/api/admin-pos/monitoreo`. Tienen fallback local, pero se disparan con timeouts de `4s-8s` incluso con servidor caído; el wizard inicial no cae a `/lan/terminals` + `/lan/bind-terminal` (`main.rs:8273-8293`) si solo hay LAN. | **(B) Degradación elegante (+ fallback LAN en Wizard):** Cortocircuitar en `0ms` cuando el circuit breaker esté abierto, informar guardado local en `PosTerminalSettingsModal` y habilitar fallback `/lan/bind-terminal` en `PosFirstTimeTerminalWizard`. |
| **Caída Abrupta (Wi-Fi activo + Servidor `500/502/503/504`)** | `components/pos/PosAppShell.tsx:884-888, 1031-1046, 1162-1195` · `lib/posApiClient.ts:404-463` | 1) `sendReq` (`:1163`) no verifica `res.status >= 500`: un `502/503/504` HTML lanza `SyntaxError` y un `500` JSON lanza `Error(data.error)`, **ninguno coincide con `isAbortOrNetwork` (`:1184`)**, abortando `F12`/`F8`/`F6` en lugar de conmutar a `LanStore :4545`. 2) Sin circuit breaker global: cada operación vuelve a esperar `7.5s-8s`. 3) `mutexActions` (`:1031`) no incluye `MOVIMIENTO_EFECTIVO_CAJA`, `REGISTRAR_ABONO_CREDITO`, `REGISTRAR_PAGO_PARCIAL`, `CIERRE_PARCIAL_TURNO`, `CIERRE_TOTAL_CAJA`, `CREAR_CLIENTE_POS` ni `CREAR_INSUMO_RAPIDO_POS`. | **Blindaje Crítico (`WP-RES-03`):** Circuit breaker con cooldown `15s`, clasificación de HTTP `5xx` y `SyntaxError` de gateway como fallo de red/servidor, timeouts `3500ms` y mutex extendido a todas las mutaciones financieras. |
| **Reconexión y Drenaje (`Offline -> Online`)** | `components/pos/PosAppShell.tsx:1222-1475` · `app/api/pos/route.ts:4805-4947` | 1) **Bug de cuarentena injusta (`PosAppShell.tsx:1285-1290`):** `chunk.filter` salta una operación padre en backoff (`nextRetryAt > now`) y envía en el mismo lote a sus operaciones hijas (`FACTURAR_ORDEN`, `MOVIMIENTO_EFECTIVO_CAJA`), provocando `404`/`4xx` repetidos hasta mandarlas a **CUARENTENA**. 2) **`remapPayload` incompleto en cliente (`:1273`):** no remapea `cliente_id`, `temp_cliente_id`, `insumo_id` ni `items_detalle[].insumo_id` entre lotes de 25 ops. 3) **Timers recreados (`:1435, 1475`):** `syncBidirectionalWithCloud` depende de `syncingProgress` y `offlineQueue`, recreando intervalos en pleno sync. 4) `ordenActivaId` en `PosAppShell` no se actualiza si fue remapeado en `idMap`. | **Blindaje Crítico (`WP-RES-04`):** Single-flight por ref estable, propagación cliente de `blockedEntities` para ops en backoff, `idMap` completo (`sesion`, `orden`, `item`, `cliente`, `insumo`) y reconciliación no destructiva. |
| **Operación Online Continua (Polling vs Mutaciones y Espejo)** | `components/pos/PosAppShell.tsx:732-760, 793-797, 874-880` | 1) **`eliana_pos_snapshot_v1` corrupto a los `3.5s` (`:876`):** cada `fetchPosState('live')` sobrescribe `localStorage['eliana_pos_snapshot_v1']` con `data` de `scope=live`, **borrando `productos`, `clientes`, `operarios`, `categorias` y `creditosClientes`** del respaldo local. 2) **`applyPosPayload` sin guardia temporal en caja/flujo (`:732-760`):** un `GET scope=live` iniciado antes de un `F8`, apertura de turno o creación de cliente pisa `sesionActiva`, `salidasDiaCaja` y `flujoEfectivoDetallado` al llegar tarde. 3) `fetchPosInFlightRef` (`:793`) permite carrera simultánea `live` vs `full`. | **Blindaje Crítico (`WP-RES-03`):** Secuencia monotónica `fetchSeq` + `lastStateMutationAtMs` en `applyPosPayload`, merge conservador en `eliana_pos_snapshot_v1` y actualización inmediata del espejo `LanStore` tras mutaciones de catálogo. |

---

## 2. Decisiones de Diseño (3 Decisiones con Default Sensato)

### Decisión 1 — Producto / Insumo Nuevo Escrito en `F8` Estando Offline
- **Política adoptada (Default Sensato — UUID v4 Canónico Extremo a Extremo):**
  1. Si el cajero usa **"Crear insumo rápido"** (`CREAR_INSUMO_RAPIDO_POS`), el cliente genera un **UUID v4 canónico** (`insumo_id`), `LanStore :4545` lo inserta de inmediato en `root["insumos"]` y en la tabla SQLite `local_insumos`, devuelve `{ success: true, insumo }` en `0ms` y encola `CREAR_INSUMO_RAPIDO_POS` en `sync_outbox` antes de `MOVIMIENTO_EFECTIVO_CAJA`.
  2. Si el cajero escribe un nombre de producto nuevo directo en `Costo / Insumo` y pulsa `+ Otro` o `Enter` **sin** abrir "Crear insumo rápido" (`insumo_id === null`), el movimiento de caja se registra y archiva normalmente con su descripción/cantidad/unidad/subtotal en `items_detalle` (sin bloquear la salida de efectivo); al sincronizar online, `MOVIMIENTO_EFECTIVO_CAJA` impacta `libro_caja_registros` con el costo contable completo y, si el ítem lleva `auto_create_insumo: false` (default cuando no se pidió alta en catálogo), no contamina `catalogo_insumos` con compras ocasionales, mientras que si fue creado con `CREAR_INSUMO_RAPIDO_POS`, `SYNC_OUTBOX_BATCH` reconcilia por UUID v4 o `nombre_normalizado` (`uq_catalogo_insumos_nombre_norm_activo`), registra `idMap[clientInsumoId] = canonicalServerId`, remapea `items_detalle[].insumo_id` e impacta Kardex idempotentemente (`caja_pos:{registro_id}:{idx}`).

### Decisión 2 — Política de Circuit Breaker, Timeouts de Red y Espejo Caliente (`scope=full` + `local_db.rs`)
- **Política adoptada (Default Sensato — Fast-Fail Predecible + Espejo Completo):**
  1. **Timeouts estrictos:** Mutaciones interactivas (`F12`, `F6`, `F7`, `F8`, `ABRIR_TURNO_CAJA`, `CREAR_CLIENTE_POS`, `CREAR_INSUMO_RAPIDO_POS`): **`3500ms`**. Operaciones pesadas (`CIERRE_PARCIAL_TURNO`, `CIERRE_TOTAL_CAJA`, `GET scope=full`): **`5000ms`**. Lote background `SYNC_OUTBOX_BATCH`: **`12000ms`**.
  2. **Circuit Breaker compartido en `lib/posApiClient.ts`:** Se abre (`OPEN` durante **`15s`**) ante `navigator.onLine === false`, `1` fallo de transporte/timeout/`500`/`502`/`503`/`504`/`SyntaxError` HTML en mutación interactiva, o `2` fallos seguidos en polling. Mientras está `OPEN`, toda llamada `posFetch` operativa falla en `0ms` con error tipado `PosCloudUnavailableError`, conmutando `executePosAction` y `ABRIR_TURNO_CAJA` directo a `LanStore :4545` sin volver a esperar `3.5s` en cada clic. Solo el sonda `/api/health` (`2500ms`) en estado `HALF_OPEN` cierra el circuito al confirmar `200 OK`.
  3. **Hidratación y espejo caliente:** `GET /api/pos?scope=full` incorpora `salidasCatalog: { insumos, subcategoriasPos, categoriasContables, conceptosGastoRecientes, categoriasGastoRecientes }` (`scope=live` queda intacto en peso). `LanStore::write_state` y `local_db.rs` (`local_insumos` + `kv_snapshot`) mantienen espejo caliente permanente en cada `scope=full` y tras cada alta local/online de cliente o insumo, refrescando `scope=full` automáticamente al arrancar, al cambiar `catalogVersion`, al terminar `SYNC_OUTBOX_BATCH` y cada `15 min` en background online.

### Decisión 3 — Protección de Borradores y Modales Activos Durante la Rehidratación Post-Reconexión
- **Política adoptada (Default Sensato — Reconciliación No Destructiva Aware-of-UI):**
  - Al llegar `pendingOps === 0`, `fetchPosState('full')` hidrata catálogos, cartera y saldos en caliente **sin desmontar ni resetear** modales abiertos (`PosCashFlowModal` `F7`/`F8`, `PosCheckoutModal` `F12`, compositor de grupos/Menú del Día o formulario de cliente).
  - Si `ordenActivaId` tenía un ID remapeado en `idMap`, se actualiza silenciosamente al UUID canónico; si la orden activa tiene mutaciones locales en vuelo (`inFlightOrderIdsRef`) o ítems borrados recientes (`tombstones`), `reconcileServerOrdersWithTombstonesAndInFlight` preserva la copia local; y ningún campo financiero de turno (`sesionActiva`, `salidasDiaCaja`, `flujoEfectivoDetallado`, `abonosCreditoHoy`) puede ser sobrescrito por un `GET` cuyo `fetchStartedAtMs < lastMutationAtMs`.

---

## 3. Plan de Trabajo Atómico para Helium Medium (`WP-RES-01` a `WP-RES-04`)

> **Reglas globales obligatorias para todos los WPs:**
> - **Cero imports `next/*`** en `lib/*`, `hooks/pos/*`, `components/pos/*` y `components/comandero/*`.
> - **Ubicación de tests:** Todos los tests unitarios TypeScript deben crearse o editarse exclusivamente en **`tests/`** (prohibido usar `__tests__/`).
> - **Ediciones quirúrgicas:** No reescribir archivos completos ni crear modales o rutas paralelas duplicadas.

---

### `WP-RES-01` — Capa de Datos Offline-First para Catálogos `F8`, SQLite `local_insumos`, `LanStore` y Paridad Backend `MOVIMIENTO_EFECTIVO_CAJA`

- **Dependencias:** Ninguna (punto de partida).
- **Archivos exactos a modificar / crear:**
  - `app/api/pos/route.ts`
  - `src-tauri/src/local_db.rs`
  - `src-tauri/src/main.rs`
  - `components/pos/types.ts`
  - `tests/f8OfflineParityAndCatalogs.test.ts` *(nuevo)*
- **Fuera de alcance:** No modificar aún `PosCashFlowModal.tsx`, `PosProductsModule.tsx` ni el circuit breaker de `lib/posApiClient.ts` (corresponden a `WP-RES-02` y `WP-RES-03`).
- **Pasos exactos:**
  1. **SQL / Esquema PostgreSQL:** No requiere migración DDL (las columnas e índices `uq_catalogo_insumos_nombre_norm_activo`, `uq_libro_caja_reg_idem` y `uq_libro_caja_recibo_consecutivo` ya existen y fueron verificados en Supabase).
  2. **API `GET /api/pos?scope=full` (`app/api/pos/route.ts`):**
     - Extraer helper interno `loadSalidasCatalogData(supabase)` reutilizado tanto por `rawScope === 'salidas_catalog'` (compatibilidad legacy) como por el `Promise.all` de `scope === 'full'` (sin tocar `scope === 'live'` ni `scope === 'delta'`).
     - Incluir en la consulta:
       - `insumos`: `catalogo_insumos` (`activo = true`, incluyendo `ultimo_costo_compra`, `costo_unitario_base`, `costo_unitario_kg`, `unidad_medida`, `presentacion_compra`, `unidades_por_presentacion`, `categoria`, `categoria_contable_id`, `subcategoria_id`, `subcategoria_concepto`, `activo`).
       - `subcategoriasPos`: `fetchHierarchyTree(supabase)` filtrado por `visible_en_pos === true`.
       - `categoriasContables`: `contabilidad_categorias` (`activa = true AND aplica_pos_caja_menor = true`), corrigiendo el `[]` hardcoded actual de `route.ts:261`.
       - `conceptosGastoRecientes` (top 30) y `categoriasGastoRecientes` (top 15) de `libro_caja_registros` (`tipo_libro = 'CAJA_MENOR'`).
     - Exponer en `responsePayload` cuando `scope === 'full'`: `insumos`, `subcategoriasPos`, `categoriasContables`, `conceptosGastoRecientes`, `categoriasGastoRecientes`.
  3. **Backend `CREAR_INSUMO_RAPIDO_POS` y `MOVIMIENTO_EFECTIVO_CAJA` (`app/api/pos/route.ts`):**
     - En `CREAR_INSUMO_RAPIDO_POS` (`:2393-2441`): aceptar `id` / `insumo_id` / `temp_insumo_id` UUID v4 opcional generado por el cliente; verificar primero idempotencia por `id`, luego búsqueda case/accent-insensitive sobre `nombre_normalizado` (y capturar error `23505` de `uq_catalogo_insumos_nombre_norm_activo` o `catalogo_insumos_codigo_key` devolviendo el insumo existente con `{ success: true, reconciled: true, insumo }` en vez de `500`).
     - En `MOVIMIENTO_EFECTIVO_CAJA` (`:2444-2800`):
       - Conservar `presentacion_compra` y `unidades_por_presentacion` al normalizar `itemsDetalle` (`:2447-2461`).
       - **Desactivar la guardia heurística de 15s (`:2660-2681`)** cuando `idempKey` esté presente o `body.__from_outbox_batch === true` (la idempotencia exacta ya la garantiza `uq_libro_caja_reg_idem` + la consulta por `idempotency_key` de `:2642-2657`).
       - Si viene `body.consecutivo_offline` (ej. `RC-OFF-261220-0001`) y `conceptoTexto` aún no contiene `[REF-OFFLINE:`, anexar idempotentemente ` [REF-OFFLINE: ${consecutivo_offline}]` al `concepto` guardado en `libro_caja_registros`.
       - Preservar `todayStr = body.fecha || getColombiaDateStr()` como fecha contable `D1` cuando se sincroniza en `D2`.
  4. **SQLite Local (`src-tauri/src/local_db.rs`):**
     - Crear tabla `local_insumos` (`id TEXT PRIMARY KEY`, `codigo TEXT`, `nombre TEXT NOT NULL`, `categoria TEXT`, `unidad_medida TEXT`, `activo INTEGER DEFAULT 1`, `payload_json TEXT NOT NULL`, `updated_at_ms INTEGER NOT NULL`) con índice por `LOWER(nombre)`.
     - En `save_snapshot_and_index`, indexar `root["insumos"]` en `local_insumos` (siguiendo el mismo patrón transaccional de `local_clientes` en `local_db.rs:251-324`) y persistir `local_movimientos_caja` desde `root["movimientosEfectivoTurno"]`.
     - Añadir helper `list_local_insumos(&self) -> Vec<serde_json::Value>`.
  5. **Motor `LanStore :4545` (`src-tauri/src/main.rs`):**
     - En `LanStore::write_state` (`:877-901`), añadir `"insumos"`, `"subcategoriasPos"`, `"categoriasContables"`, `"conceptosGastoRecientes"` y `"categoriasGastoRecientes"` a la lista de claves estáticas preservadas cuando llega un snapshot `scope=live`.
     - En `read_state_for_caja_id_opts_since` (`:774-786`), añadir esas 5 claves al filtro `if lite_mode` para mantener liviano el payload de comanderas (`lite=1`), entregándolas completas en `GET /lan/state` (`lite=0`) para Caja Principal y Cajas Secundarias.
     - Implementar rama `action == "CREAR_INSUMO_RAPIDO_POS"` en `apply_and_queue_action` y `apply_pending_overlay`: validar `nombre` no vacío, deduplicar contra `root["insumos"]` por nombre normalizado, asignar UUID v4 (respetando el enviado por el cliente si es UUID v4 válido), insertar en `root["insumos"]`, devolver `extra_resp.insert("insumo", insumo_json)` y encolar en `sync_outbox` / `pendingOps`. Bloquear en `COMANDERO_FORBIDDEN`.
     - En `apply_movimiento_efectivo_on_root` (`:3622-3674`), incluir en el objeto `recibo` devuelto para `SALIDA` los campos `cantidad`, `unidadMedida`, `costoUnitario` e `itemsDetalle` (`op_json.get("items_detalle")`) idénticos a la respuesta online (`route.ts:2784-2799`).
- **Tests obligatorios:**
  - `cargo test --manifest-path src-tauri/Cargo.toml` (añadir tests Rust: persistencia de `local_insumos` + preservación de catálogos `F8` tras `write_state(scope=live)` + `CREAR_INSUMO_RAPIDO_POS` offline + `MOVIMIENTO_EFECTIVO_CAJA` multi-ítem devolviendo `itemsDetalle` y `RC-OFF-...`).
  - `npx tsc --noEmit`
  - `npm run test:unit` (`tests/f8OfflineParityAndCatalogs.test.ts`).

---

### `WP-RES-02` — Refactor Offline-First del Modal `F8` y Eliminación / Degradación Elegante de Endpoints Online-Only

- **Dependencias:** `WP-RES-01`.
- **Archivos exactos a modificar / crear:**
  - `components/pos/PosCashFlowModal.tsx`
  - `components/pos/PosAppShell.tsx`
  - `components/pos/PosProductsModule.tsx`
  - `components/pos/PosMenuDelDiaAdminModal.tsx`
  - `components/pos/PosCrmOrdersModule.tsx`
  - `components/pos/PosFirstTimeTerminalWizard.tsx`
  - `components/pos/PosTerminalSettingsModal.tsx`
  - `components/comandero/ComanderoMyMovementsModal.tsx`
  - `lib/posMultiTerminal.ts`
  - `app/api/pos/route.ts` *(acción `ACTUALIZAR_ESTADO_COCINA` para KDS híbrido)*
  - `src-tauri/src/main.rs` *(acción `ACTUALIZAR_ESTADO_COCINA` en `LanStore`)*
  - `tests/posOfflineEndpointsAudit.test.ts` *(nuevo)*
- **Fuera de alcance:** No tocar lógica tributaria, arqueos X/Z (`PosCashCutView.tsx`) ni `PosCheckoutModal.tsx`.
- **Pasos exactos:**
  1. **Refactor 100% Offline-First de `PosCashFlowModal.tsx`:**
     - Recibir por props desde `PosAppShell.tsx`: `initialInsumos`, `operarios`, `initialSubcategoriasPos`, `initialCategoriasContables`, `initialConceptosRecientes`, `initialCategoriasExtra`, `isOnline`, `onInsumoCreated`.
     - Eliminar la dependencia bloqueante de `posFetch('/api/pos?scope=salidas_catalog')`: inicializar instantáneamente en `0ms` desde los catálogos ya hidratados en `PosAppShell` (`scope=full` / `LanStore` / SQLite), usando `localStorage['eliana_pos_salidas_catalog_v1']` solo como respaldo terciario y haciendo refresh silencioso únicamente si `isOnline === true` y los catálogos recibidos por props están vacíos.
     - Mapear `operarios` de `PosAppShell` como fuente primaria de `empleados` (`id`, `nombre_cajero`, `username`, `cargo_area`), auto-seleccionando `cargosDisponibles[0]?.id` cuando `cargoSeleccionado` no exista en `cargosDisponibles` (resolviendo el bug de `'Personal Cocina'`).
     - En `handleCrearInsumoRapido`: generar `id = generatePosUuid()` en el cliente y enviarlo en `executePosAction('CREAR_INSUMO_RAPIDO_POS', { id, nombre, unidad_medida, categoria, idempotency_key })`, actualizando tanto el estado local del modal como `onInsumoCreated(nuevo)` en `PosAppShell` (y espejo `LanStore` si está online).
     - Unificar el cálculo de `factorPres` (`presentacion_compra` y `unidades_por_presentacion`) en un helper compartido usado tanto por `handleAddLineItem` (`+ Otro`) como por el ítem en edición al pulsar `Enter` en `handleSubmit`.
     - **Cajón e impresión instantáneos (`0ms` lag de red):** Tras resolver `executePosAction('MOVIMIENTO_EFECTIVO_CAJA', ...)`, renderizar `setReciboGenerado(recibo)`, disparar `openCashDrawer()` y `printSalidaEfectivoTicket(recibo)` (archivando `RECIBO_CAJA` + `SALIDA_CAJA` en `Impresiones_POS/<YYYY-MM-DD>/Cierres_y_Tickets/`) **antes** o en paralelo no-bloqueante con `void onCompleted()`, evitando que un hipo de red congele la apertura del cajón RJ11.
  2. **Eliminación de `fetch` Online-Only `(A) Must-work Offline` en el resto del POS:**
     - **Domicilios (`PosAppShell.tsx:2126-2181`):** Eliminar ambos `posFetch('/api/admin-pos/clientes...')`; resolver búsqueda telefónica 100% en memoria sobre `clientesDomicilioCache` (hidratado por `scope=full` + `local_clientes` de `WP-F4-04`).
     - **Productos `F3` (`PosProductsModule.tsx:65-77`):** Eliminar `fetch('/api/catalogo')`; recibir `insumosCatalogo` por props desde `PosAppShell` para poblar `kardexInsumos` tanto en Tauri Desktop como offline.
     - **KDS Cocina (`PosAppShell.tsx:5674` + `app/api/pos/route.ts` + `src-tauri/src/main.rs`):** Reemplazar `posFetch('/api/pos/kds')` por `executePosAction('ACTUALIZAR_ESTADO_COCINA', { orden_id, estado_cocina })`. Soportar `ACTUALIZAR_ESTADO_COCINA` en `app/api/pos/route.ts` (misma lógica de `app/api/pos/kds/route.ts:72-90`, idempotente) y en `LanStore` (`main.rs`, actualizando `estado_cocina` en la orden y `estado_kds` en ítems `COMANDADO`). Añadir `CREAR_INSUMO_RAPIDO_POS` a `COMANDERO_FORBIDDEN_ACTIONS` en `lib/posMultiTerminal.ts`.
     - **Comandero Android (`ComanderoMyMovementsModal.tsx:193-205`):** Si `navigator.onLine === false` o `preferLocalOnly === true` y existe `localOrdenesFallback`, aplicar snapshot local en `0ms` sin esperar `2500ms`.
  3. **Degradación Elegante `(B)` en vistas cloud/admin:**
     - **`PosCrmOrdersModule.tsx`:** Recibir `isOnline: boolean`; cuando `!isOnline`, mostrar banner ámbar compacto `"Modo sin internet: mostrando últimos pedidos CRM sincronizados. Para tomar un pedido nuevo en caja se requiere conexión al servidor."` y deshabilitar limpiamente el botón `Generar Ticket` con tooltip claro.
     - **`PosMenuDelDiaAdminModal.tsx`:** Añadir `timeoutMs: 4000` en las 4 mutaciones de configuración de grupos y banner de aviso si `!navigator.onLine`, conservando intacto el borrador en pantalla si falla el guardado.
     - **`PosTerminalSettingsModal.tsx` y `PosFirstTimeTerminalWizard.tsx`:** En `PosTerminalSettingsModal`, si `PUT /api/empresa` falla por red, notificar explícitamente `"Configuración guardada en este equipo (pendiente sincronizar datos de empresa al volver internet)"`. En `PosFirstTimeTerminalWizard`, si falla `/api/pos/cajas`, ofrecer vinculación local contra Caja Principal LAN (`/lan/terminals` y `/lan/bind-terminal` ya disponibles en `main.rs:8273-8293`).
- **Tests obligatorios:**
  - `npx tsc --noEmit`
  - `npm run test:unit` (`tests/posOfflineEndpointsAudit.test.ts` verificando normalización multi-ítem `F8`, ausencia de llamadas a `/api/admin-pos/clientes` y `/api/catalogo`, y reglas `COMANDERO_FORBIDDEN_ACTIONS`).
  - `cargo test --manifest-path src-tauri/Cargo.toml` (test de `ACTUALIZAR_ESTADO_COCINA` offline en `LanStore`).

---

### `WP-RES-03` — Blindaje de Caída Abrupta (Timeouts + Circuit Breaker + Fast-Path `5xx`) y Estabilidad Online (Anti-Race Polling + Espejo Caliente)

- **Dependencias:** `WP-RES-01`, `WP-RES-02`.
- **Archivos exactos a modificar / crear:**
  - `lib/posApiClient.ts`
  - `lib/posOptimisticEngine.ts`
  - `components/pos/PosAppShell.tsx`
  - `hooks/pos/usePosShiftAndHardware.ts`
  - `tests/posCircuitBreakerAndOnlineRaces.test.ts` *(nuevo)*
- **Fuera de alcance:** Drenaje `SYNC_OUTBOX_BATCH` y remapeo `idMap` post-reconexión (cubiertos en `WP-RES-04`).
- **Pasos exactos:**
  1. **Circuit Breaker y Clasificación de Caída de Servidor en `lib/posApiClient.ts`:**
     - Implementar estado ligero de circuito en memoria (`CLOSED` | `OPEN` | `HALF_OPEN`) con helpers exportados puros/testeables: `getPosCloudCircuitState()`, `recordPosCloudSuccess()`, `recordPosCloudFailure(reason)`, `resetPosCloudCircuit()`, `isRetriableCloudOutageError(err, httpStatus)`.
     - Clasificar como **caída de nube conmutable a LAN (`isRetriableCloudOutageError === true`)**:
       - `navigator.onLine === false`, `TypeError` (`Failed to fetch`), `AbortError` / `TimeoutError`.
       - Respuestas HTTP **`502`**, **`503`**, **`504`**, **`520-524`** (Cloudflare/Vercel timeouts).
       - Respuestas HTTP **`500`** cuando el cuerpo no sea un error de negocio tipado (`code`) o sea HTML / error de conexión upstream a Supabase (`fetch failed`, `ECONNRESET`, `ETIMEDOUT`, `upstream`, `SyntaxError` al parsear HTML de gateway).
       - **Nunca** clasificar como caída de red los códigos `400`, `401`, `403`, `404`, `409`, `422` (errores legítimos de validación/negocio/PIN).
     - En `posFetch(path, init)`:
       - Añadir opción `bypassCircuit?: boolean` (usada solo por `/api/health` y `SYNC_OUTBOX_BATCH` probe).
       - Si el circuito está `OPEN` (cooldown `15_000ms` activo) y `!init.bypassCircuit`, lanzar en `0ms` `PosCloudUnavailableError` sin abrir socket ni esperar timeout.
       - Ajustar timeouts: `3500ms` para mutaciones interactivas (`executePosAction`, `ABRIR_TURNO_CAJA`), `5000ms` para `CIERRE_*` y `GET scope=full`, `4000ms` para `GET scope=live`.
  2. **Conmutación Instantánea en `executePosAction` y `ABRIR_TURNO_CAJA` (`PosAppShell.tsx`):**
     - En `executePosAction` (`:1162-1195`): verificar `res.status` y parsear con `parseJsonSafe`; si `isRetriableCloudOutageError(err, res?.status)`, abrir circuit breaker (`recordPosCloudFailure`), pasar `setIsOnline(false)` + `setLanConnected(true)` y ejecutar `ensureSupervisorPinOffline()` + `runLanFallback()` de inmediato.
     - Ampliar `mutexActions` (`:1031-1046`) para cubrir: `FACTURAR_ORDEN`, `ENVIAR_COMANDA`, `DEVOLVER_ITEM_FACTURADO`, `DEVOLVER_TICKET_COMPLETO`, `ABRIR_TURNO_CAJA`, `MOVIMIENTO_EFECTIVO_CAJA`, `REGISTRAR_ABONO_CREDITO`, `REGISTRAR_PAGO_PARCIAL`, `ELIMINAR_PAGO_PARCIAL`, `CIERRE_PARCIAL_TURNO`, `CIERRE_TOTAL_CAJA`, `CREAR_CLIENTE_POS` y `CREAR_INSUMO_RAPIDO_POS`.
     - En `onOpenShift` (`:3560-3624`): si `!navigator.onLine || !isOnline || lanConnected || isLanHostedWeb || getPosCloudCircuitState().isOpen`, ir en `0ms` directo a autenticación offline + `lanPostAction('ABRIR_TURNO_CAJA')` sin esperar `posFetch`. Si intenta online y recibe `5xx`/HTML/timeout, caer al bloque offline. Ejecutar `void refreshTerminalCajas(...)` en background no-bloqueante (`timeoutMs: 3000`).
  3. **Estabilidad Online Continua (Anti-Race Polling + Espejo Caliente):**
     - **Anti-race en `fetchPosState` y `applyPosPayload` (`PosAppShell.tsx:673-882` + `lib/posOptimisticEngine.ts`):**
       - Añadir `fetchSeqRef` monotónico y `lastMutationAtRef` (actualizado al iniciar y al completar cualquier `executePosAction` o `onOpenShift`).
       - Si termina un `GET scope=live` pero mientras estaba en vuelo ya se aplicó un `fetchSeq` más nuevo (p.ej. un `scope=full`) o `fetchStartedAtMs < lastMutationAtRef.current`, **no sobrescribir** `sesionActiva`, `sesionesHoy`, `salidasDiaCaja`, `entradasEfectivoHoy`, `abonosCreditoHoy`, `abonosEfectivoHoy`, `abonosDatafonoHoy`, `abonosTransferenciaHoy`, `flujoEfectivoDetallado`, `consolidadoDia` ni `resumenTurnoCaja` con datos viejos (disparar un `scope=live` fresco post-mutación).
     - **Fix de corrupción de `eliana_pos_snapshot_v1` (`PosAppShell.tsx:874-880`):**
       - Crear helper puro `mergePosSnapshotPreservingCatalogs(prevSnap, incomingData)` en `lib/posOptimisticEngine.ts` para que un `scope=live` **jamás borre** `productos`, `clientes`, `operarios`, `categorias`, `zonas`, `creditosClientes`, `insumos`, `subcategoriasPos`, `categoriasContables`, `conceptosGastoRecientes` ni `empresaConfig` guardados previamente en `localStorage['eliana_pos_snapshot_v1']`.
     - **Espejo caliente inmediato en `LanStore`:**
       - Tras `CREAR_CLIENTE_POS`, `ACTUALIZAR_CLIENTE_POS`, `ELIMINAR_CLIENTE_POS`, `CREAR_INSUMO_RAPIDO_POS` o `GUARDAR_PRODUCTO_POS` exitosos en modo Online, empujar en background el catálogo actualizado a `lanSyncSnapshot(effectiveLanHost, ...)` en Caja Principal, más un refresh periódico `scope=full` cada `15 min` mientras esté Online para mantener `eliana_pos_local.db` al día al segundo.
- **Tests obligatorios:**
  - `npx tsc --noEmit`
  - `npm run test:unit` (`tests/posCircuitBreakerAndOnlineRaces.test.ts` cubriendo: `502`/`503`/`504` HTML -> fallback LAN, `400`/`403`/`409` -> NO fallback LAN, cooldown `15s` `OPEN` -> `HALF_OPEN` -> `CLOSED`, `mergePosSnapshotPreservingCatalogs` en `scope=live`, y descarte de `GET` obsoleto iniciado antes de una salida `F8` o apertura de turno).
  - `cargo test --manifest-path src-tauri/Cargo.toml`

---

### `WP-RES-04` — Blindaje de Reconexión (`SYNC_OUTBOX_BATCH` Single-Flight, Orden Determinístico, `idMap` Integral, Rehidratación Segura) + Verificación de 6 Builds y `PROJECT_CONTEXT.md`

- **Dependencias:** `WP-RES-01`, `WP-RES-02`, `WP-RES-03`.
- **Archivos exactos a modificar / crear:**
  - `lib/posOutboxSyncEngine.ts` *(nuevo motor puro sin `next/*` para preparación determinística de lotes, bloqueo de dependencias en backoff y remapeo `idMap`)*
  - `app/api/pos/route.ts`
  - `components/pos/PosAppShell.tsx`
  - `src-tauri/src/main.rs`
  - `tests/posOutboxReconnectIntegrity.test.ts` *(nuevo)*
  - `docs/PROJECT_CONTEXT.md`
- **Fuera de alcance:** Nuevas vistas UI o cambios al modelo contable/tributario.
- **Pasos exactos:**
  1. **Motor Puro de Preparación y Dependencias de Outbox (`lib/posOutboxSyncEngine.ts`):**
     - Implementar `extractOutboxEntityKeys(op)` cubriendo las 4 familias de entidades: `sesion:` (`sesion_id`, `sesion_caja_id`, `temp_sesion_id`), `cliente:` (`cliente_id`, `temp_cliente_id`, `id` en acciones de cliente), `insumo:` (`insumo_id`, `temp_insumo_id`, `items_detalle[].insumo_id`, `id` en `CREAR_INSUMO_RAPIDO_POS`) y `orden:` (`orden_id`, `temp_orden_id`, `orden_origen_id`, `orden_destino_id`).
     - Implementar `prepareDeterministicOutboxChunk(allOps, retryMap, idMap, nowMs, chunkSize = 25)`:
       - Preservar el orden causal FIFO (`seq ASC`), pero **si una operación padre tiene `nowMs < retryMeta.nextRetryAt` (en backoff)**, registrar todas sus `entityKeys` en `clientBlockedEntities` para que **ninguna operación hija posterior** de esa misma sesión, cliente, insumo u orden viaje huérfana en el lote (cerrando de raíz el bug de `PosAppShell.tsx:1285` que enviaba `FACTURAR_ORDEN` sin `ABRIR_O_AGREGAR_ORDEN` y causaba cuarentena falsa).
     - Implementar `remapOutboxOperationPayload(op, idMap)` aplicando `idMap` de forma uniforme sobre: `orden_id`, `temp_orden_id`, `orden_origen_id`, `orden_destino_id`, `item_id`, `sesion_caja_id`, `sesion_id`, `temp_sesion_id`, `cliente_id`, `temp_cliente_id`, `insumo_id`, `temp_insumo_id` y cada elemento de `items_detalle[].insumo_id`.
  2. **Paridad de `idMap` y Freno de Dependencia en Servidor (`app/api/pos/route.ts:4805-4947`):**
     - En `SYNC_OUTBOX_BATCH`:
       - Extender `extractEntityKeys` (`:4819`) con claves `insumo:` (`insumo_id`, `temp_insumo_id`, `items_detalle[].insumo_id`).
       - Extender el remapeo intra-lote (`:4845-4869`) para incluir `item_id`, `insumo_id`, `temp_insumo_id` y `items_detalle[].insumo_id`.
       - Al recibir respuesta exitosa de sub-request (`:4894-4926`), capturar también `subData?.insumo?.id` mapeando `rawOp.id` / `rawOp.insumo_id` / `rawOp.temp_insumo_id` -> `String(subData.insumo.id)`.
  3. **Single-Flight Real y Rehidratación No Destructiva (`PosAppShell.tsx:1222-1475`):**
     - Eliminar `syncingProgress` y `offlineQueue` de las dependencias reactivas que recreaban `syncBidirectionalWithCloud` y reiniciaban `reconnectTimer` / `lanDrainTimer` (leer siempre `offlineQueueRef.current` y proteger con un único `syncPromiseRef.current`).
     - Al sondar `/api/health` en `syncBidirectionalWithCloud`, pasar `{ timeoutMs: 2500, bypassCircuit: true }` y al recibir `200 OK` llamar `recordPosCloudSuccess()`.
     - Aplicar `newMappings` (`idMap`) sobre `ordenActivaId` si la orden abierta en pantalla fue remapeada (`setOrdenActivaId((prev) => (prev && newMappings[prev] ? newMappings[prev] : prev))`).
     - Ejecutar `await fetchPosState('full')` post-drenaje **únicamente cuando `afterAckOps.length === 0 && remainingLocal.length === 0`**, extendiendo `shouldBlockCloudPayloadForPendingOutbox` para bloquear también en Cajas Secundarias si `offlineQueueLength > 0`.
     - Garantizar que durante `fetchPosState('full')` post-reconexión no se cierre ningún modal activo (`cashFlowModal`, `showCheckoutModal`, `activeGroupInstanceId`, borradores de `PosClientsModuleView`) y que `LanStore` reciba inmediatamente el snapshot `full` reconciliado.
  4. **Verificación Integral Final (6 Targets) y Mapa Vivo:**
     - Actualizar `docs/PROJECT_CONTEXT.md` (manteniéndolo `< 350` líneas) documentando `local_insumos`, el circuit breaker de `posApiClient.ts`, `posOutboxSyncEngine.ts` y la paridad total de `F8`.
- **Tests y compilaciones obligatorias de cierre:**
  1. Verificación estática `0` imports `next/*` en `lib/*`, `hooks/pos/*`, `components/pos/*`, `components/comandero/*` y `0` archivos en `__tests__/`.
  2. `npx tsc --noEmit`
  3. `npm run test:unit` (incluyendo `tests/f8OfflineParityAndCatalogs.test.ts`, `tests/posOfflineEndpointsAudit.test.ts`, `tests/posCircuitBreakerAndOnlineRaces.test.ts`, `tests/posOutboxReconnectIntegrity.test.ts` y suites previas).
  4. `cargo test --manifest-path src-tauri/Cargo.toml`
  5. `npm run build:pos-desktop`
  6. `npm run build:comandero`
  7. `npm run build`

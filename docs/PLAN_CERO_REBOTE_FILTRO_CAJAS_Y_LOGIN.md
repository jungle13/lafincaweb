# AUDITORÍA FORENSE Y PLAN ARQUITECTÓNICO — CERO REBOTE (ONLINE/OFFLINE), FILTRO VISUAL DE TICKETS EN CAJAS, REDISEÑO LOGIN PRINCIPAL Y FIX DE PRECUENTAS DESDE COMANDERAS

**Proyecto:** ELIANA POS / Choclos y Asados La Finca  
**Rol de Diseño:** Arquitecto Principal (Antigravity Carbon)  
**Motor de Ejecución Destino:** Helium Medium (`WP-REB-01` → `WP-REB-05`)  
**Referencia Viva:** `docs/PROJECT_CONTEXT.md`  

## Invariantes Arquitectónicos Inquebrantables
1. **Cero migraciones SQL nuevas** (`supabase/migrations/*` intacto; cero DDL).
2. **Cero imports `next/*`** en `lib/*`, `hooks/pos/*`, `components/pos/*`, `components/comandero/*`, `components/admin-pos/*` y en componentes compartidos con `pos-desktop/main.tsx` (`components/auth/ElianaLoginSurface.tsx`).
3. **Cero exports no-HTTP** en `app/api/**/route.ts` (solo `GET`, `POST`, `PUT`, `PATCH`, `DELETE`, `OPTIONS`, `HEAD` y directivas Next permitidas).
4. **Tests estrictamente en `tests/`** (prohibido `__tests__/`).
5. **Preservación total** de `WP-RES`, `WP-AUTO`, `WP-PRT`, `WP-CAT`, `WP-BUG` y `WP-PAR-01..05` (`CAJA_PRINCIPAL === CAJA_AUXILIAR` por capacidad `isCashRegister`, y aislamiento estricto por mesero en Comanderas intacto).
6. **Layout y Scroll seguro:** jamás bloquear el scroll con `h-screen overflow-hidden` sin contenedor hijo directo `flex-1 min-h-0 overflow-y-auto`.

---

## 1. DIAGNÓSTICO FORENSE EXACTO (`archivo:línea`)

### 1.1. Los 5 Vectores Forenses del Bug de Rebote (Online y Offline)

#### Vector 1 — Carreras entre `fetchPosState` / `lanWaitChange` / Polling y Mutaciones en Vuelo (Desktop + Android)
- **`lib/posOptimisticEngine.ts:967-1000` (`shouldSkipStaleCashPayload`) + `components/pos/PosAppShell.tsx:840-880` (`applyPosPayload`):**
  - Cuando un `GET` inició antes de la última mutación (`fetchStartedAtMs < lastMutationAtMs`), `shouldSkipStaleCashPayload` **solo protege saldos de caja** (`skipCashFields: true`), pero **deja pasar intactos `data.mesas` (`PosAppShell.tsx:865-867`, `setMesas(data.mesas)` crudo sin reconciliación alguna) y `data.ordenes` (`PosAppShell.tsx:868-880`)**.
- **`components/pos/PosAppShell.tsx:1314-1326` (Self-Echo en `lanWaitChange` `:4545`):**
  - Cada mutación en `CAJA_PRINCIPAL`, `CAJA_AUXILIAR` o `COMANDERO_PC` incrementa `lanVersion` en `:4545` y despierta por `Condvar` (`src-tauri/src/main.rs:602`) en `<25ms` al propio `lanWaitChange` de la terminal emisora, llamando `applyPosPayload(res)` **sin `fetchStartedAtMs`, sin `mutationEpoch` y sin filtrar su propio eco**. Si hay una 2.ª acción encadenada o una respuesta parcial, el eco pisa el estado optimista local.
- **`hooks/pos/usePosOrderMutations.ts:305-315` + `components/pos/PosAppShell.tsx:2558-2566`:**
  - `inFlightOrderIdsRef.current.delete(orderKey)` libera el candado inmediatamente en el `finally` del `POST` (cero ventana de asentamiento `settleUntilMs`) y dispara `scheduleDebouncedLiveSync()` a los `350ms`. Si `GET /api/pos` o un snapshot de `:4545` aún trae el estado previo (1–3s de propagación), la orden ya no está en `inFlightOrderIdsRef` y **revierte visualmente** hasta el siguiente ciclo.
- **`components/comandero/ComanderoMobileApp.tsx` (Omisión Crítica de `inFlightOrderIdsRef` en 9 flujos):**
  - `inFlightOrderIdsRef.current.add(targetOrderId)` solo se invoca en `1077, 1189, 1243, 1286, 1335`, pero **NO se invoca** en:
    1. `handleOpenMesa` (`599-620`)
    2. `handleCreateParaLlevar` (`639-660`)
    3. `addProductDirect` (`740-796`)
    4. `handleApplyMenuDiaSurcharge` (`853-874`)
    5. `handleAddGroupItems` (`937-1009`)
    6. `handleCancelUncommandedOrder` (`1376-1392`)
    7. `handleSendComanda` (`1516-1554`)
    8. `handlePrintPrecuenta` (`1615-1642`)
    9. `CAMBIAR_ESTADO_MANUAL_MESA` (`1996-2015`)
  - Como resultado, tanto el polling cada `2.5s/6s` (`ComanderoMobileApp.tsx:250-257, 275-282`) como el long-poll `waitComanderoLanChange` (`287-333, 312-319`) ejecutan `reconcileServerOrdersWithTombstonesAndInFlight` con `inFlightOrderIds` vacío y **borran o revierten instantáneamente** los tickets/ítems optimistas recién creados o modificados en Android.

#### Vector 2 — Ping-Pong Dual-Source (`LanStore :4545` ↔ Cloud `GET /api/pos`) y Regresión Post-ACK en `write_state`
- **`components/pos/PosAppShell.tsx:1060-1138, 1350` + `pos-desktop/main.tsx:333-341`:**
  - `CAJA_PRINCIPAL` consulta `GET /api/pos?scope=live` cada `3.5s` (`1350`). Cuando el `GET` se disparó en `T0` (antes de que `SYNC_OUTBOX_BATCH` completara `lanAckPendingOps` en `PosAppShell.tsx:2011`), al resolverse la promesa en `1086` `lanGetPendingOps` ya devuelve `0` (`mustBlockCloud = false` en `1100-1105`).
  - Acto seguido, `PosAppShell.tsx:1128` aplica esa foto Cloud atrasada en React (`applyPosPayload(data)`) y **`PosAppShell.tsx:1137` llama `lanSyncSnapshot(cur.effectiveLanHost, snapshotWithEmpresa)`** (`POST /lan/sync-cache` en `src-tauri/src/main.rs:9886-9890`). El mismo patrón ocurre sin coordinación en el keepalive del Hub (`pos-desktop/main.tsx:333-341`).
- **`src-tauri/src/main.rs:990-1189` (`LanStore::write_state`):**
  - `write_state` reemplaza el estado de `:4545` con el snapshot entrante, re-aplicando únicamente `preserved_ops` que aún siguen sin ACK en `pending_ops` (`1132-1167`). **No conserva una ventana post-ACK (`recently_acked_ops`) ni tombstones post-ACK de órdenes anuladas/facturadas o ítems eliminados**, e incrementa incondicionalmente `lanVersion = prev + 1` (`1002, 1126`) emitiendo `notify_version` (`Condvar` en `602`).
  - Consecuencia: el snapshot Cloud atrasado 1–3s sobrescribe `:4545` y propaga el estado viejo a todas las Cajas Auxiliares y Comanderas (efecto **rebote global en toda la red LAN**), hasta que el siguiente `GET /api/pos` vuelve a traer el cambio ya persistido en Supabase.

#### Vector 3 — Promoción de IDs (`temp-*` → `off-ord-*`/`lan-*` → Supabase UUID) y Pérdida de Foco
- **`hooks/pos/usePosOrderMutations.ts:426-432` (`handleAbrirMesa`), `498-504` (`handleNuevaVentaMostrador`) y `2642-2648` (`handleCrearDomicilio`):**
  - Si el backend devuelve un ID distinto al `newUuid` local (ej. `rpc_abrir_o_agregar_orden` reutiliza `orden_activa_id` existente en `supabase/migrations/20261217160000_fix_pos_audit_rpcs.sql:516-518` o `:4545` asigna `off-ord-*` en `src-tauri/src/main.rs:7490`), el hook ejecuta `setOrdenActivaId(resOrden.id)` **pero no renombra `ord.id` dentro de `ordenes` ni `mesa.orden_activa_id` dentro de `mesas`**, dejando `ordenActiva === null` (`PosAppShell.tsx:2292-2300`) y parpadeando la pantalla a vacío hasta el siguiente refetch.
- **`hooks/pos/usePosOrderMutations.ts:695-697, 910-912` vs `components/pos/PosAppShell.tsx:2333-2338`:**
  - Al promover `tempItemId` a `matchedRealItem.id`, no se remapea `selectedItemId`, perdiendo la selección activa del cajero para `+`/`-`/notas/descuento.
- **`components/pos/PosAppShell.tsx:2005-2009` (`SYNC_OUTBOX_BATCH` `batchNewMappings`):**
  - Actualiza `setOrdenActivaId`, pero no aplica el remapeo atómico sobre `ordenes`, `mesas` ni un registro bidireccional de alias.
- **`components/comandero/ComanderoMobileApp.tsx:409-453`:**
  - En la transición `temp-*` → `off-ord-*` → `uuid`, si `inFlightMutationsRef.current === 0` antes de que el snapshot traiga el nuevo ID canónico, la línea `450` ejecuta `setActiveOrdenId(null)` expulsando al mesero al mapa de mesas.

#### Vector 4 — Mutaciones Concurrentes Fuera de Orden y Refetch Prematuro Post-Mutación
- **Acciones fuera de `enqueueOrderMutation` (sin cola FIFO por ticket ni bloqueo de snapshots obsoletos):**
  - `components/pos/PosAppShell.tsx`: `6771-6782` (`ACTUALIZAR_ESTADO_COCINA`), `6906-6909` (`ACTUALIZAR_ESTADO_DOMICILIO`), `6929-6950` (`TOMAR_PEDIDO_CRM_EN_CAJA`), `7406-7435` (`ENVIAR_COMANDA` pre-cobro), `7899-7919` (`ASIGNAR_MESERO_ORDEN`), `7951-7962` (`ACTUALIZAR_NOTA_ORDEN`), `8062-8100` (`ACTUALIZAR_NOTA_ITEM`), `8679-8724` (`ASIGNAR_DOMICILIARIO_ORDEN`), `8763-8793` (`CAMBIAR_ESTADO_MANUAL_MESA`).
  - `hooks/pos/usePosOrderMutations.ts`: `1201-1241` (`handleConfirmCompoundProduct`), `1265-1303` (`handleAgregarVarios`), `1483-1534` (`handleConfirmCancelCommanded`), `1663-1731` (`handleConfirmarCancelarTicket` con ítems comandados), y `2887` (`handleAppendMenuDiaNote`, que invoca `enqueueOrderMutation(null, ...)` dejando el ticket desprotegido!).
- **Clics rápidos `+` / `+` / `-` sobre cantidades:**
  - `hooks/pos/usePosOrderMutations.ts:1558` (`handleCambiarCantidadItem`) y `components/comandero/ComanderoMobileApp.tsx:1161` (`handleChangeQty`) leen `Number(item.cantidad) + delta` del objeto `item` capturado en el closure de React en vez de leer la última cantidad acumulada en el store optimista/cola, enviando `N+1` duplicado o ejecutando requests concurrentes fuera de orden.
- **Refetch LAN prematuro dentro de `executePosAction`:**
  - `components/pos/PosAppShell.tsx:1499-1505` y `1603-1609` llaman `lanGetState` + `applyPosPayload` apenas `shouldReconcileLanStateAfterMutation(inFlightPosMutationsRef.current)` (`lib/posOptimisticEngine.ts:883`, umbral `<= 1`) da `true`, compitiendo contra un segundo clic inmediato del usuario.

#### Vector 5 — Ausencia de Núcleo Único de Intenciones Pendientes, Overlays por Campo y Tombstones Compartido (PC + Android)
- `lib/posOptimisticEngine.ts:759-861` (`reconcileServerOrdersWithTombstonesAndInFlight`) solo soporta tombstones de ítems y reemplazo grueso por `inFlightOrderIds`. Carece de:
  1. `mutationEpoch` monotónico por cliente y por `orderKey`.
  2. Tombstones con TTL para **órdenes completas** (`deletedOrderIds`: anuladas, eliminadas sin comandar, facturadas o absorbidas por unión de mesa).
  3. Overlays granulares por campo (`pendingCreatedOrders`, `pendingCreatedItemsByOrder`, `patchedOrdersById`, `patchedItemsById`, `patchedMesasByNumero`) con ventana de asentamiento post-ACK (`settleUntilMs`).
  4. `BidirectionalIdAliasMap` (`tempId ↔ lanId ↔ uuid`) compartido entre `PosAppShell`, `usePosOrderMutations`, `useMenuDelDiaFlow` y `ComanderoMobileApp`.

---

### 1.2. Esquema Real de Base de Datos para el Filtro Visual en Cajas (Cero Migraciones SQL)

#### A. Columnas reales existentes en `public.pos_ordenes` (verificadas contra PostgreSQL en vivo + `rpc_pos_snapshot_delta`)
`rpc_pos_snapshot_delta` (`supabase/migrations/20261204170000_pos_performance_delta_rpc.sql:86`) proyecta `to_jsonb(o.*)`, por lo que el snapshot `/api/pos` **ya entrega todas las columnas reales de `pos_ordenes`**:
1. **Eje Terminal / Dispositivo de origen:**
   - `caja_id` (`uuid`, nullable) y `caja_nombre` (`varchar`, default `'CAJA PRINCIPAL'`).
   - `comandera_origen_id` (`uuid`, nullable) y `comandera_origen_nombre` (`text`, nullable) — creadas en `supabase/migrations/20261209210000_pos_architecture_6_pillars.sql:70-71`.
   - **Comportamiento actual del RPC:** `rpc_abrir_o_agregar_orden` (`supabase/migrations/20261217160000_fix_pos_audit_rpcs.sql:471-560`) **ya sella al insertar** `caja_id = v_caja_id` y `caja_nombre = v_caja_nombre` de la terminal creadora (Caja Principal, Caja Auxiliar o Comandera) y **no los sobrescribe** en `UPDATE` mientras la orden permanece `ABIERTA` o `PRECUENTA` (`495-509`), además de sellar inmutablemente `comandera_origen_id` / `comandera_origen_nombre` cuando participa una comandera (`506-507, 540-541`).
   - **Ajuste sin SQL:** tipar `caja_id`, `comandera_origen_id`, `comandera_origen_nombre` y `creado_por_usuario` en `PosOrden` (`components/pos/types.ts:157-205`) y sellarlos desde `0ms` en `createOptimisticOrderBase` (`lib/posOptimisticEngine.ts:68-123`), `LanStore` (`src-tauri/src/main.rs:2128-2147, 7525-7555`) y `app/api/pos/comandero-bridge/route.ts:523-610`.
   - **Resolución canónica de terminal origen:** `originTerminalId = orden.comandera_origen_id || orden.caja_id || null` y `originTerminalName = orden.comandera_origen_nombre || orden.caja_nombre || 'CAJA PRINCIPAL'`.
2. **Eje Usuario / Mesero / Creador:**
   - `mesero_nombre` (`varchar`), `creado_por_usuario` (`text`) y `cajero_nombre` (`varchar`) (nota forense: `mesero_id` no existe en `public.pos_ordenes`; el match de usuario se realiza con normalización canónica case/accent-insensitive contra `username` y `nombre` de `libro_caja_usuarios`).
3. **Eje Canal / Tipo de operación + Pedidos CRM:**
   - `canal_venta` (`varchar`: `'SALON_MESA' | 'MOSTRADOR_LLEVAR' | 'DOMICILIO'`), `origen_pedido` (`text`, default `'POS_DIRECTO'`, `'CRM'` para pedidos entrantes CRM) y `crm_pedido_id` (`uuid`, nullable).
   - Clasificación determinista de los 4 canales del filtro:
     - `PEDIDOS_CRM`: `Boolean(orden.crm_pedido_id) || String(orden.origen_pedido || '').toUpperCase() === 'CRM'`
     - `MESAS_SALON`: no es CRM y `orden.canal_venta === 'SALON_MESA'` (o `mesa_numero != null` sin canal explícito)
     - `DOMICILIOS`: no es CRM y `orden.canal_venta === 'DOMICILIO'`
     - `MOSTRADOR_LLEVAR`: no es CRM y `orden.canal_venta === 'MOSTRADOR_LLEVAR'`

#### B. Persistencia del Preset por Caja desde `/admin-pos` con Cero Migraciones SQL
- **Hallazgo forense en PostgreSQL vivo:** `public.pos_cajas` posee exactamente **17 columnas escalares** (`id`, `nombre`, `password_caja`, `es_principal`, `device_id`, `ip_local`, `ultima_conexion_at`, `activa`, `created_at`, `tipo_terminal`, `device_token_hash`, `pairing_code`, `allow_cloud_mobile`, `separa_comandas_estacion`, `impresora_recibos_id`, `impresora_comandas_id`, `monedero_dispositivo_id`) y **ninguna columna JSON/JSONB**. Asimismo, las 3 columnas JSONB de `empresa_config` tienen `CHECK (jsonb_typeof(...) = 'array')`.
- **Columna JSONB existente y libre de CHECK restrictivo en producción:** `public.pos_plantillas_informes.configuracion` (`JSONB NOT NULL DEFAULT '{}'::JSONB`, migración `supabase/migrations/20261202193000_informes_pos_motor_dinamico_plantillas.sql:514-525`), con `tipo_base TEXT NOT NULL` sin `CHECK` y `nivel_detalle = 'ESTANDAR'`.
- **Mecanismo 0-SQL limpio y auditable:**
  1. `app/api/admin-pos/cajas/route.ts` persiste el preset de cada caja mediante upsert lógico sobre `pos_plantillas_informes` con `tipo_base = 'SYS_CAJA_TICKET_VISIBILITY'`, `nombre = 'SYS_CAJA_VISIBILITY:' + cajaId`, `nivel_detalle = 'ESTANDAR'` y `configuracion = { caja_id: cajaId, ticket_visibility_filter: sanitizedFilter, updated_at, updated_by }`, invocando inmediatamente `bumpPosCatalogVersion(supabase)`.
  2. `app/api/informes/route.ts:149` filtra `.neq('tipo_base', 'SYS_CAJA_TICKET_VISIBILITY')` para que estos registros de sistema jamás aparezcan en la biblioteca de plantillas de informes.
  3. `GET /api/admin-pos/cajas` (`app/api/admin-pos/cajas/route.ts:53-77`), `GET /api/pos/cajas` (`app/api/pos/cajas/route.ts:17-54`) y `getCajasYDispositivosCached()` en `app/api/pos/route.ts:168-219` hidratan `ticket_visibility_filter` en cada objeto `PosCaja` de `cajasCatalogo`, incluyéndolo en el hash ETag de `scope=live` (`app/api/pos/route.ts:1009-1020`) para propagación instantánea a `PosAppShell` y `LanStore :4545` sin reiniciar ejecutables.

---

### 1.3. Diagnóstico Forense del Login Principal (`/?standby=1` y Desktop)
- **Flujo Web (`/?standby=1`):**
  - `app/layout.tsx:60-80` envuelve la app en `<AuthProvider>` (`context/AuthContext.tsx:56-182`) → `<AuthGuard>` (`components/auth/AuthGuard.tsx:12-102`).
  - `components/auth/AuthGuard.tsx:20-27, 55-68` detecta `?standby=1`, presenta `<ElianaBrandStandbyScreen>` (`components/brand/ElianaBrandStandbyScreen.tsx:17-145`) y al despertar (`onWake` en `59-64`) limpia `?standby=1` con `router.replace(pathname || '/')` pasando a renderizar `<LoginForm />` (`AuthGuard.tsx:67`).
  - **`components/auth/LoginForm.tsx:10-138` (UI en `57-136`):** renderiza actualmente el lienzo oscuro plano `bg-slate-950/70` (`57`) y la tarjeta negra flotante `bg-[#0B1120] border border-slate-800/90` (`58`) con inputs oscuros `bg-slate-900/90` (`95, 112`), sin iconos `User`/`Lock`, sin botón mostrar/ocultar contraseña (`Eye`/`EyeOff`), e importa `useRouter` de `next/navigation` en la línea `4`.
- **Flujo Desktop (`pos-desktop/main.tsx`):**
  - **`pos-desktop/main.tsx:692-818` (`handleLogin` en `438-560`):** mantiene un formulario de login **duplicado** (`max-w-sm bg-white border-[#E4E4E7]`) sin `Eye`/`EyeOff`, sin split-card de marca, con barra propia de controles Tauri (`694-726`) y selector `Servidor nube` (`778-815`).

---

### 1.4. Causa Raíz Exacta: Por Qué una Precuenta desde Comandera se Guarda y Rotula como Comanda

La traza forense de punta a punta reveló **3 eslabones encadenados (`archivo:línea`)**:

1. **Eslabón 1 (Causa directa del guardado en `Comandas/` con título `"COMANDA"`):**
   - Cuando `COMANDERO_ANDROID` (`components/comandero/ComanderoMobileApp.tsx:1601-1612, 1618-1635` → `printComandaSmart` en `lib/comanderoLanClient.ts:836-856` o `IMPRIMIR_PRECUENTA` en `app/api/pos/comandero-bridge/route.ts:1042-1054`) o `COMANDERO_PC` (`lib/posHardwareBridge.ts:968-986` / `hooks/pos/usePosOrderMutations.ts:1992-2031`) encolan una Precuenta en `public.pos_cola_impresion` (con `estacion = 'PRECUENTA'` o `'CAJA'`), **`CAJA_PRINCIPAL`** reclama `impresionesRemotasPendientes` mediante `GET /api/pos?claim_print=1` (`app/api/pos/route.ts:914-927`).
   - Tanto **`components/pos/PosAppShell.tsx:1145-1153`** como el worker keepalive del Hub **`pos-desktop/main.tsx:354-363`** **ignoran `job.estacion` y `job.orden_id`** (`pos-desktop/main.tsx:360` incluso registra el job como `COMANDA-${job.id}`) y llaman incondicionalmente a **`printRawEscPosRemote(content, printerTarget)`**.
   - **`lib/posHardwareBridge.ts:1152-1162` tiene quemado literalmente:**
     ```ts
     export async function printRawEscPosRemote(rawText: string, printerIpOverride?: string) {
       ...
       return sendRawTicketOutput('COMANDA REMOTA 4G', rawText, cfg, printerIpOverride, {
         categoria: 'Comandas',
         consecutivo: 'REMOTA-4G',
       });
     }
     ```
   - Esto obliga a `archivePrintableAsPdf` (`lib/posHardwareBridge.ts:950-958, 701-746` → `save_printable_pdf` en `src-tauri/src/main.rs:10387-10428`) a guardar el PDF de la Precuenta en **`Impresiones_POS/<YYYY-MM-DD>/Comandas/COMANDA_REMOTA_4G_REMOTA-4G_<HH-mm-ss>.pdf`**, a titular `<title>COMANDA REMOTA 4G</title>` en el fallback HTML (`posHardwareBridge.ts:1073`), y a buscar estación `'COMANDA'` en `impresorasEstaciones` (`posHardwareBridge.ts:923-929`).

2. **Eslabón 2 (Desvío erróneo hacia Impresora de Cocina al solicitar Precuenta desde Comandera):**
   - En **`lib/posPeripheralManager.ts:112-118`** (`resolvePrinterForAction` para `purpose === 'PRECUENTA'`) y en **`app/api/pos/comandero-bridge/route.ts:481-487`** (`resolveTerminalPrinterRoute('PRECUENTA')`): dado que una terminal `COMANDERO_SALON` tiene `impresora_recibos_id = null` y sí tiene `impresora_comandas_id` (apuntando a la impresora de Cocina), **la línea `116` (`currentCaja?.impresora_comandas_id`) y la línea `484` (`terminal!.impresora_comandas_id`) seleccionan la impresora de Comandas/Cocina del comandero ANTES de evaluar `principal.impresora_recibos_id` (`posPeripheralManager.ts:128-131` / `comandero-bridge:485`)**.

3. **Eslabón 3 (Pérdida de `tipo = 'PRECUENTA'` en relevo LAN `:4545/lan/print`, fallback `'CAJA'` y precedencia de categoría PDF):**
   - `lib/comanderoLanClient.ts:809-817` (`printComandaSmart`) y `lib/posHardwareBridge.ts:1039, 1398-1415` (`lanRemotePrint`) envían a `POST /lan/print` (`src-tauri/src/main.rs:9937-9992`) únicamente `{ printerIp, content, job_key }` sin `ticket_type: 'PRECUENTA'`, `titulo: 'PRECUENTA'` ni `consecutivo` (además, `:4545/lan/print` imprime directo por socket/spooler sin guardar el respaldo PDF en `Precuentas/` cuando Caja Principal actúa como servidor de impresión LAN).
   - `lib/posHardwareBridge.ts:966` (`tryCloudQueueFallback`) degrada cualquier no-comanda a `estacion: 'CAJA'` en vez de preservar `estacion: 'PRECUENTA'`.
   - `lib/posHardwareBridge.ts:625-646` (`inferPdfCategoryFromTitle`) evalúa la regex de `'Comandas'` (`COMANDA|COCINA|PARRILLA|\bBAR\b`) **antes** que `'Precuentas'`.
   - `components/comandero/ComanderoMobileApp.tsx:1601-1637` puede disparar `printComandaSmart` (que en fallback 4G encola en `pos_cola_impresion`) y luego llamar `IMPRIMIR_PRECUENTA` en `comandero-bridge` (`1042-1054`), duplicando el trabajo en cola si no se coordina `skipServerEnqueue`.

---

## 2. CONTRATOS ARQUITECTÓNICOS EXACTOS

### 2.1. `lib/posOptimisticReconciler.ts` (Puro, cero `next/*`, cero React — compartido PC + Android)

```ts
import type { PosMesa, PosOrden, PosOrdenItem } from '@/components/pos/types';

export interface TombstoneEntry {
  id: string;
  reason: 'CANCELLED' | 'DELETED' | 'INVOICED' | 'MERGED';
  epoch: number;
  createdAtMs: number;
  expiresAtMs: number; // Default TTL: 25_000 ms (cubre latencia Cloud + outbox offline)
  orderId?: string;
  groupInstanceId?: string | null;
}

export interface OrderFieldOverlay {
  orderKey: string;
  epoch: number;
  updatedAtMs: number;
  settleUntilMs: number; // Default post-ACK settle window: 6_000 ms
  patch: Partial<PosOrden>;
}

export interface ItemFieldOverlay {
  itemKey: string;
  orderKey: string;
  epoch: number;
  updatedAtMs: number;
  settleUntilMs: number;
  patch: Partial<PosOrdenItem>;
}

export interface MesaFieldOverlay {
  mesaNumero: number;
  epoch: number;
  updatedAtMs: number;
  settleUntilMs: number;
  patch: Partial<PosMesa>;
}

export interface ReconcileSnapshotInput {
  incomingOrders: PosOrden[];
  incomingMesas?: PosMesa[];
  currentOrders: PosOrden[];
  currentMesas?: PosMesa[];
  requestStartedAtMs: number;
  requestEpoch: number;
  incomingLanVersion?: number | null;
  source: 'LAN_WAIT' | 'LAN_GET' | 'CLOUD_POLL' | 'MUTATION_RESPONSE' | 'OUTBOX_SYNC';
  nowMs?: number;
}

export interface ReconcileSnapshotResult {
  accepted: boolean;
  skipReason?: 'REGRESSIVE_LAN_VERSION' | 'STALE_EPOCH_DURING_MUTATION';
  orders: PosOrden[];
  mesas: PosMesa[];
  remappedActiveOrderId: string | null;
  remappedSelectedItemId: string | null;
}

export interface PendingOrderIntentStore {
  getCurrentEpoch(): number;
  bumpEpoch(): number;

  // Monotonic LAN version guard (anti self-echo & anti regressive snapshot)
  observeLanVersion(version: number | null | undefined, fromSelfMutation?: boolean): boolean;
  getHighestLanVersion(): number;
  shouldAcceptSnapshotForEpoch(meta: {
    requestEpoch: number;
    requestStartedAtMs: number;
    incomingLanVersion?: number | null;
    source: ReconcileSnapshotInput['source'];
  }): boolean;

  // In-flight & post-ACK settle tracking
  beginOrderMutation(orderKey: string, nowMs?: number): { epoch: number; token: string };
  endOrderMutation(orderKey: string, token: string, opts?: { settleMs?: number; failed4xx?: boolean; nowMs?: number }): void;
  isOrderProtected(orderKey: string, nowMs?: number): boolean;

  // Bidirectional ID Alias Map (temp-* <-> off-ord-*/lan-* <-> supabase uuid)
  registerIdAlias(fromId: string, toId: string, kind: 'ORDER' | 'ITEM'): void;
  resolveCanonicalOrderId(id: string | null | undefined): string | null;
  resolveCanonicalItemId(id: string | null | undefined): string | null;
  areEquivalentOrderIds(a: string | null | undefined, b: string | null | undefined): boolean;

  // Tombstones & Granular Overlays
  markOrderDeleted(orderId: string, reason: TombstoneEntry['reason'], ttlMs?: number, nowMs?: number): void;
  markItemDeleted(params: { itemId: string; orderId?: string; groupInstanceId?: string | null; ttlMs?: number; nowMs?: number }): void;
  recordPendingCreatedOrder(order: PosOrden, settleMs?: number, nowMs?: number): void;
  recordPendingCreatedItem(orderId: string, item: PosOrdenItem, settleMs?: number, nowMs?: number): void;
  recordOrderPatch(orderId: string, patch: Partial<PosOrden>, settleMs?: number, nowMs?: number): void;
  recordItemPatch(orderId: string, itemId: string, patch: Partial<PosOrdenItem>, settleMs?: number, nowMs?: number): void;
  recordMesaPatch(mesaNumero: number, patch: Partial<PosMesa>, settleMs?: number, nowMs?: number): void;

  // Rollback explícito SOLO ante error definitivo 4xx de negocio
  rollbackIntentOn4xx(params: { orderId?: string; itemId?: string; mesaNumero?: number }): void;

  // Reconciliación obligatoria antes de TODO setOrdenes / setMesas
  reconcileIncomingOrdersSnapshot(
    input: ReconcileSnapshotInput,
    focus?: { activeOrderId?: string | null; selectedItemId?: string | null }
  ): ReconcileSnapshotResult;

  pruneExpired(nowMs?: number): void;
}

export function createPendingOrderIntentStore(): PendingOrderIntentStore;
```

**Reglas matemáticas del reconciliador (`reconcileIncomingOrdersSnapshot`):**
1. **Guarda monotónica de `lanVersion`:** si `incomingLanVersion != null && incomingLanVersion < highestLanVersion`, el snapshot se descarta (`accepted: false`, `REGRESSIVE_LAN_VERSION`).
2. **Deduplicación por alias canónico (`temp-* ↔ off-ord-* ↔ uuid`):** antes de mezclar `incomingOrders`, todo `order.id` e `item.id` pasa por `resolveCanonicalOrderId` / `resolveCanonicalItemId`; si en el estado local existía el alias temporal y el servidor ya trae el UUID canónico, se fusionan en **una sola entidad con el UUID canónico** (cero duplicación visual) y se devuelven `remappedActiveOrderId` y `remappedSelectedItemId` actualizados atómicamente.
3. **Tombstones impermeables (`deletedOrderIds`, `deletedItemIds`):** ninguna orden ni ítem con tombstone vigente (`nowMs < expiresAtMs`, comparando `id`, alias y `grupo_instancia_id`) puede resucitar por un `GET` atrasado.
4. **Preservación de creaciones pendientes:** toda orden en `pendingCreatedOrders` (y todo ítem en `pendingCreatedItemsByOrder`) que aún no aparezca en `incomingOrders` mientras está `inFlight` o dentro de `settleUntilMs` (o pendiente en outbox offline) se inyecta en la colección reconciliada sin parpadeo.
5. **Overlays de campos (`patchedOrdersById`, `patchedItemsById`, `patchedMesasByNumero`):** mientras una orden/ítem/mesa esté `inFlight` o `nowMs < settleUntilMs` y el snapshot entrante haya iniciado antes del commit (`requestStartedAtMs <= updatedAtMs`), prevalece el patch local (cantidad, nota, precio, `mesero_nombre`, `mesa_numero`, `canal_venta`, `estado`, `enviado_cocina`, `estado_manual`). Cuando el snapshot entrante ya converge con el valor esperado, el overlay se limpia anticipadamente.

---

### 2.2. `lib/posOrderMutationQueue.ts` (Puro, cero `next/*`, cero React)

```ts
export interface QueuedMutationDescriptor<TResult = unknown> {
  orderKey: string;               // ID canónico o alias; se resuelve dinámicamente vía aliasResolver
  tableLocks?: number[];          // Mesas involucradas (serializa abrir/mover/unir/separar/estado manual)
  coalesceKey?: string;           // Ej: `QTY:${canonicalItemId}` o `NOTE_ORD:${canonicalOrderId}`
  actionName: string;
  execute: (ctx: { resolvedOrderId: string; signal: AbortSignal }) => Promise<TResult>;
  onDefinitive4xxRollback?: (err: Error & { status?: number }) => void;
}

export interface PosOrderMutationQueue {
  enqueue<TResult>(descriptor: QueuedMutationDescriptor<TResult>): Promise<TResult>;
  getPendingCount(orderKey?: string): number;
  hasInFlightMutations(): boolean;
  registerAliasResolver(fn: (orderKey: string) => string): void;
}

export function createPosOrderMutationQueue(): PosOrderMutationQueue;
```

**Comportamiento garantizado:**
- **FIFO estricto por `orderKey` canónico:** si una orden nace como `temp-1` y durante el `POST` 1 se promueve a `uuid-99`, los `POST` 2 y 3 ya encolados reciben automáticamente `resolvedOrderId = 'uuid-99'`.
- **Lock transversal de mesas (`tableLocks`):** operaciones `ABRIR_MESA`, `CAMBIAR_CANAL_ORDEN`, `UNIR_MESA_CONTIGUA`, `SEPARAR_MESA_CONTIGUA` y `CAMBIAR_ESTADO_MANUAL_MESA` adquieren en orden ascendente los candados `mesa:<n>` evitando deadlocks y condiciones de carrera entre dos clics seguidos sobre la misma mesa.
- **Coalescencia de clics rápidos `+`/`-`:** mientras el `POST` 1 de cantidad de un ítem está en vuelo, los clics `+`, `+`, `-` subsecuentes actualizan instantáneamente el overlay local (acumulando sobre el último valor optimista, jamás sobre el closure viejo) y reemplazan/fusionan la tarea en espera con el mismo `coalesceKey` (`QTY:<itemId>`), disparando un único `POST` final con la cantidad neta exacta (o `ELIMINAR_ITEM_PENDIENTE` si llega a `0`).
- **Política de Rollback:** **únicamente** errores HTTP `4xx` definitivos de negocio (`400`, `403`, `404`, `409`, `422` sin código de red/offline) invocan `onDefinitive4xxRollback`; errores de red, `timeout`, `5xx` o encolado offline conservan el estado optimista y pasan a `LanStore` / outbox.

---

### 2.3. Blindaje Anti-Regresión en `LanStore :4545` (`src-tauri/src/main.rs`)

1. **Ventana de protección Post-ACK (`recently_acked_ops`) en `LanStore`:**
   - Añadir en la memoria de `LanStore` (`src-tauri/src/main.rs:585-620`) un buffer acotado `recently_acked_ops: VecDeque<(u64 /* acked_at_ms */, PendingLanOp)>` con TTL `12_000 ms`.
   - En `ack_pending_ops` (`main.rs:940-985`), al retirar operaciones confirmadas por `SYNC_OUTBOX_BATCH`, moverlas a `recently_acked_ops` con timestamp `now_ms()`.
   - En `LanStore::write_state` (`POST /lan/sync-cache`, `main.rs:990-1189`): aceptar metadato opcional `snapshot_fetched_at_ms` en el payload. Después de aplicar el snapshot Cloud base, re-aplicar:
     - Todas las operaciones de `recently_acked_ops` no expiradas cuyo efecto aún no esté reflejado en el snapshot Cloud (incluyendo no resucitar órdenes anuladas/facturadas ni ítems eliminados durante los últimos `12_000 ms`).
     - Todas las operaciones aún presentes en `pending_ops` (`sync_outbox`).
2. **Supresión de Ping-Pong Cloud ↔ LAN (`lanVersion` estrictamente monotónico y sin wakeup espurio):**
   - En `LanStore::write_state`, comparar el hash/contenido efectivo (`ordenes`, `mesas`, `turnoActivo`, `catalogVersion`) antes y después de fusionar el snapshot Cloud. **Si el snapshot Cloud no produjo cambios efectivos reales**, **NO incrementar `lanVersion`** ni disparar `Condvar::notify_all()`, cortando de raíz el bucle `GET /api/pos` → `lanSyncSnapshot` → `lanWaitChange` → re-render en toda la red local.
   - En `PosAppShell.tsx:1060-1138` y `pos-desktop/main.tsx:333-341`, prohibir llamar `lanSyncSnapshot` si durante el vuelo del `GET /api/pos` ocurrió cualquier mutación local o cambio de `lanVersion` (`lanVersionAfter !== lanVersionBeforeFetch`).
3. **Sellado de origen en `:4545`:**
   - En `apply_lan_mutation_inner` (`src-tauri/src/main.rs:2128-2147, 7525-7555`), al crear una orden offline/LAN preservar `caja_id`, `caja_nombre`, `comandera_origen_id`, `comandera_origen_nombre` y `creado_por_usuario` enviados en el payload sin sobrescribirlos en ediciones posteriores.

---

### 2.4. `lib/posCashierTicketFilter.ts` + Botón Ojo (`Eye`) en Cajas + Control Centralizado en `/admin-pos`

#### A. Capacidad de Terminal (`lib/posTerminalCapabilities.ts`)
- Extender `PosTerminalCapabilities` con `canConfigureTicketVisibilityFilter: boolean`, habilitado exactamente para `isCashRegister` (`CAJA_PRINCIPAL` y `CAJA_AUXILIAR` = `true`; `COMANDERO_PC` y `COMANDERO_ANDROID` = `false`). **No modifica en absoluto `lib/posTicketVisibility.ts` (`WP-PAR-03`)**, manteniendo intacto el aislamiento estricto por mesero en Comanderas.

#### B. Motor Puro `lib/posCashierTicketFilter.ts` (cero `next/*`, cero React)
```ts
import type { Operario, PosCaja, PosOrden } from '@/components/pos/types';

export type CashierFilterChannelKey =
  | 'MESAS_SALON'
  | 'MOSTRADOR_LLEVAR'
  | 'DOMICILIOS'
  | 'PEDIDOS_CRM';

export interface CashierTicketVisibilityFilter {
  /** Lista vacía [] significa "TODOS" en ese eje */
  terminalKeys: string[];          // IDs o nombres normalizados de terminales origen
  userKeys: string[];              // Nombres/usernames normalizados de meseros/creadores
  channels: CashierFilterChannelKey[]; // [] = todos los canales
  alwaysShowNewLocalTickets: boolean;  // true por defecto
}

export interface ResolvedCashierTicketFilterState {
  effectiveFilter: CashierTicketVisibilityFilter;
  source: 'MANUAL_SESSION' | 'CAJA_WEB_PRESET' | 'ALL_DEFAULT';
  isFilteringActive: boolean;
  activeAxesSummary: string[]; // Para tooltip del badge: ej. ["Canal: Mesas / Salón", "Usuario: MARIA"]
}

export interface ApplyCashierTicketFilterResult {
  visibleOrders: PosOrden[];
  totalOpenCount: number;
  visibleCount: number;
  hiddenCount: number;
}

export const DEFAULT_CASHIER_TICKET_FILTER: CashierTicketVisibilityFilter;

export function sanitizeCashierTicketFilter(raw: unknown): CashierTicketVisibilityFilter;
export function classifyOrderFilterChannel(orden: PosOrden): CashierFilterChannelKey;
export function resolveOrderOriginTerminal(
  orden: PosOrden,
  cajasCatalogo: PosCaja[]
): { terminalId: string | null; terminalName: string; canonicalKey: string };

export function resolveEffectiveCashierTicketFilter(params: {
  manualSessionFilter: CashierTicketVisibilityFilter | null;
  cajaWebPreset: CashierTicketVisibilityFilter | null | undefined;
}): ResolvedCashierTicketFilterState;

export function filterOrdersForCashierDisplay(params: {
  openOrders: PosOrden[]; // Fuente reconciliada (NUNCA muta openOrders original)
  filter: CashierTicketVisibilityFilter;
  currentCajaId?: string | null;
  currentCajaNombre?: string | null;
  sessionCreatedOrderIds?: ReadonlySet<string>; // Tickets nuevos creados en esta sesión de caja
  cajasCatalogo?: PosCaja[];
  operarios?: Operario[];
}): ApplyCashierTicketFilterResult;
```

**Garantías Operativas:**
1. **100% Visual y No Destructivo:** `ordenes` y `ordenesAbiertas` reales permanecen intactos para `reconcileIncomingOrdersSnapshot`, `LanStore :4545`, validación de Corte de Caja (`Shift+F4` sigue alertando sobre el total real de tickets abiertos del turno) y bloqueo de mesas ocupadas en el mapa. El filtro gobierna exclusivamente la **tira superior de tickets abiertos, el listado/selector visual de cuentas y los contadores operativos visibles** de la caja, con marcador visual sutil en mesas cuyo ticket activo está filtrado.
2. **Precedencia Limpia (3 niveles):**
   - Nivel 1: Override manual del usuario en sesión desde el Botón Ojo (`localStorage` clave `pos_ticket_filter_v1:<cajaId>:<usernameNormalized>`).
   - Nivel 2: Preset configurado para esa caja desde Web (`/admin-pos` → `CAJAS`, recibido en `boundCaja.ticket_visibility_filter`).
   - Nivel 3: `DEFAULT_CASHIER_TICKET_FILTER` (todos los tickets visibles, `alwaysShowNewLocalTickets: true`).
3. **Auto-visibilidad de tickets propios recién creados:** si `alwaysShowNewLocalTickets === true` (default), cualquier ticket creado en esa caja durante la sesión (`sessionCreatedOrderIds` + alias canónicos) permanece siempre visible aunque el filtro activo excluyera su canal o usuario, evitando que un ticket recién abierto "desaparezca" ante el cajero.
4. **UX del Botón Ojo y Modal (`components/pos/PosTicketVisibilityModal.tsx`):**
   - Botón `Eye` en la barra operativa superior de `PosAppShell.tsx` (visible cuando `terminalCaps.canConfigureTicketVisibilityFilter === true`, sin pedir PIN Admin).
   - Cuando `isFilteringActive && hiddenCount > 0` (o cualquier eje activo), muestra badge destacado **`Vista filtrada · X de Y`** con `title` listando los filtros activos.
   - Si `visibleCount === 0 && totalOpenCount > 0`, renderiza en la tira/selector de tickets un aviso explícito anti-confusión: *"Hay Y tickets abiertos ocultos por tu filtro visual"* con botón de un clic **`Mostrar todos (Y)`**.
   - Atajos dentro del modal: **`Ver todos los tickets`**, **`Solo mis tickets`**, **`Restaurar configuración de la caja`** (borra el override de `localStorage` y adopta en vivo `boundCaja.ticket_visibility_filter`) y checkbox **`Mostrar siempre tickets nuevos creados en esta caja`**.
5. **Panel en `/admin-pos` → pestaña `CAJAS` (`app/admin-pos/page.tsx` + `app/api/admin-pos/cajas/route.ts`):**
   - En cada tarjeta/formulario de terminal con rol `CAJA_PRINCIPAL` o `CAJA_AUXILIAR`, sección limpia **"Filtro visual predeterminado de tickets"** con multi-selección de Canales (`Mesas / Salón`, `Mostrador / Para Llevar`, `Domicilios`, `Pedidos CRM`), Terminales origen (pobladas desde `cajas` registradas) y Usuarios/Meseros (poblados desde operarios activos), más switch `"Mostrar siempre tickets nuevos creados en esta caja"`.
   - Al guardar, `POST/PATCH /api/admin-pos/cajas` persiste el JSON en `pos_plantillas_informes.configuracion` (`tipo_base = 'SYS_CAJA_TICKET_VISIBILITY'`) y ejecuta `bumpPosCatalogVersion(supabase)` para actualización en vivo vía `/api/pos` y `:4545`.

---

### 2.5. Rediseño Visual del Login Principal (`components/auth/ElianaLoginSurface.tsx`)

- **Componente compartido `components/auth/ElianaLoginSurface.tsx` (cero imports `next/*`, cero dependencias nuevas):**
  - **Estética Light-First Enterprise POS:**
    - Lienzo luminoso `#F8FAFC` / `#F1F5F9` con gradiente radial azul ambiental sutil (`rgba(37, 99, 235, 0.08)`), contenedor `min-h-screen overflow-y-auto` (nunca bloquea scroll en pantallas bajas `768px`).
    - **Layout Split-Card en Desktop (`lg:grid-cols-12`, `max-w-4xl`) / 1 columna centrada en móvil y ventanas compactas:**
      - **Panel izquierdo de marca (`lg:col-span-5`):** superficie clara arquitectónica `#F8FAFC` → `#EFF6FF` con borde divisor `#E2E8F0`, `<ElianaBrandLogo variant="horizontal" theme="light" />` (isotipo oficial a color), insignia limpia **`Choclos y Asados La Finca`**, subtítulo operativo y 3 pilares sobrios del ecosistema (*Facturación & Caja en Tiempo Real*, *Sincronización Híbrida Cloud + LAN*, *Control de Costeo e Inventario*).
      - **Panel derecho de acceso (`lg:col-span-7`):** tarjeta blanca pura `#FFFFFF` con borde `#E2E8F0` y sombra suave enterprise; campos claros con foco `#2563EB` (`ring-2 ring-blue-600/20`), iconos `lucide-react` (`User`, `Lock`), **botón mostrar/ocultar contraseña (`Eye` / `EyeOff`)** con `aria-label`, `autoFocus` en usuario, envío con `Enter`, bloque de error inline limpio (`AlertCircle`, cero `alert()`), botón primario **`"Ingresar al Sistema"`** con spinner `Loader2`, y slot opcional `footerSlot` / `windowControlsSlot`.
- **Integración sin regresiones:**
  - `components/auth/LoginForm.tsx`: delega toda la UI a `<ElianaLoginSurface />` preservando intactos el flujo `?standby=1` con `AuthGuard.tsx`, `fetch('/api/auth', ...)`, `login(data.user)` en `AuthContext` (`WP-BUG-01`) y la redirección RBAC (`getDefaultAllowedRouteForRole`).
  - `pos-desktop/main.tsx:692-818`: reemplaza el formulario duplicado por `<ElianaLoginSurface />`, inyectando por slots los controles de ventana Tauri (`Minimizar`/`Maximizar`/`Cerrar`) y el selector desplegable de `Servidor nube`.

---

### 2.6. Contrato Punta a Punta `PRECUENTA` vs `COMANDA` (Impresión, Relevo LAN, Cola 4G y Archivo PDF)

1. **Clasificación tipada única en `lib/posHardwareBridge.ts`:**
   ```ts
   export type RemotePrintJobKind = 'PRECUENTA' | 'COMANDA' | 'PRUEBA_TERMINAL';

   export interface RemotePrintJobDescriptor {
     id?: string;
     orden_id?: string | null;
     estacion?: string | null;
     contenido_escpos: string;
     printerIpOverride?: string;
   }

   export function classifyRemotePrintJob(job: RemotePrintJobDescriptor): {
     kind: RemotePrintJobKind;
     title: 'PRECUENTA' | 'COMANDA COCINA' | 'PRUEBA DE CONEXION';
     categoriaPdf: 'Precuentas' | 'Comandas' | 'Otros';
     consecutivo: string;
   };
   ```
   - **Regla determinista de `classifyRemotePrintJob`:**
     - Es `'PRECUENTA'` si `String(job.estacion || '').trim().toUpperCase() === 'PRECUENTA'` **o** si las primeras líneas del texto contienen el encabezado `PRECUENTA` / `TOTAL A PAGAR` / `PROPINA SUGERIDA` sin encabezado `COMANDA`.
     - Si es `'PRECUENTA'`, devuelve siempre: `title = 'PRECUENTA'`, `categoriaPdf = 'Precuentas'` y `consecutivo` extraído del ticket/orden (ej. `MESA-4` o `ORD-<shortId>`, jamás `'REMOTA-4G'` ni `'COMANDA'`).
2. **Erradicación del hardcode en `printRawEscPosRemote` (`lib/posHardwareBridge.ts:1152-1162`), `PosAppShell.tsx:1145-1153` y `pos-desktop/main.tsx:354-363`:**
   - Crear `executeClaimedRemotePrintJob(job, ctx)` en `lib/posHardwareBridge.ts` e invocarlo desde `PosAppShell.tsx:1145-1153` y `pos-desktop/main.tsx:354-363` pasando el objeto `job` completo (`id`, `estacion`, `orden_id`, `contenido_escpos`).
   - Cuando `kind === 'PRECUENTA'`:
     - **Impresora destino en Caja Principal:** se resuelve con `resolvePrinterForAction({ purpose: 'PRECUENTA', currentCaja: principalCaja, ... })` → **impresora de Caja/Precuentas** (`impresora_recibos_id` / `impresoraIp` de Caja Principal), **nunca** `impresoraCocinaIp`.
     - **Título y carpeta de respaldo:** `sendRawTicketOutput('PRECUENTA', job.contenido_escpos, cfg, targetPrinter, { categoria: 'Precuentas', consecutivo })` → guarda en **`Impresiones_POS/<YYYY-MM-DD>/Precuentas/PRECUENTA_<consecutivo>_<hora>.pdf`** (jamás en `Comandas/` ni con prefijo `COMANDA_`).
   - Mantener `printRawEscPosRemote` retrocompatible delegando internamente en `classifyRemotePrintJob({ contenido_escpos: rawText, estacion })` para que ni siquiera una llamada legacy pueda archivar una Precuenta como Comanda.
3. **Corrección del enrutador de periféricos para Comanderas (`lib/posPeripheralManager.ts:112-135` y `app/api/pos/comandero-bridge/route.ts:481-498`):**
   - Para `purpose === 'PRECUENTA'` (y `purpose === 'RECIBO'`):
     1. `currentCaja?.impresora_recibos_id` (si la terminal tiene impresora propia de recibos/caja).
     2. `principalCaja?.impresora_recibos_id` (impresora de recibos/precuentas de Caja Principal).
     3. Dispositivo activo con `rol_uso === 'RECIBOS_CAJA' || rol_uso === 'AMBOS'`.
     4. **Prohibido** elegir `currentCaja.impresora_comandas_id` o `principalCaja.impresora_comandas_id` cuando el dispositivo tiene `rol_uso === 'COMANDAS_COCINA'`.
4. **Preservación de metadatos en Relevo LAN `:4545/lan/print`, Fallback Cloud y `inferPdfCategoryFromTitle`:**
   - `inferPdfCategoryFromTitle` (`lib/posHardwareBridge.ts:625-646`): evaluar **`PRECUENTA` / `PRE-CUENTA` en primer lugar**, antes de `COMANDA`/`COCINA`/`PARRILLA`/`BAR`.
   - `tryCloudQueueFallback` (`lib/posHardwareBridge.ts:960-988`): cuando `categoria === 'Precuentas'` o el título es `PRECUENTA`, encolar con **`estacion: 'PRECUENTA'`** (nunca `'CAJA'` ni `'COCINA'`).
   - `lanRemotePrint` (`lib/posHardwareBridge.ts:1398-1415`), `printComandaSmart` (`lib/comanderoLanClient.ts:793-862`, aceptando parámetro `ticketKind: 'COMANDA' | 'PRECUENTA' = 'COMANDA'`) y `POST /lan/print` (`src-tauri/src/main.rs:9937-9992`): enviar y procesar `{ printerIp, content, job_key, ticket_type, title, consecutivo }`. En `src-tauri/src/main.rs` (`handle_lan_print`), resolver carpeta/archivo de respaldo por `ticket_type` (`PRECUENTA` → subcarpeta `Precuentas` con título y prefijo `PRECUENTA_...`; `COMANDA` → subcarpeta `Comandas` con título `COMANDA`) y si `ticket_type == "PRECUENTA"` y `printerIp` viene vacío o apunta a cocina, usar la impresora de caja configurada en el host.
   - `components/comandero/ComanderoMobileApp.tsx:1601-1642`: al imprimir Precuenta, pasar `ticketKind: 'PRECUENTA'` a `printComandaSmart` y, si ya se imprimió por LAN o ya se encoló en fallback Cloud, pasar `skipQueuePrint: true` a `SOLICITAR_PRECUENTA` / omitir `IMPRIMIR_PRECUENTA` redundante para evitar doble impresión.

---

## 3. PLAN ATÓMICO DE EJECUCIÓN PARA HELIUM MEDIUM (`WP-REB-01` a `WP-REB-05`)

### `WP-REB-01` — Motores Puros Anti-Rebote (`posOptimisticReconciler` + `posOrderMutationQueue`) y Blindaje `:4545`
- **Archivos a crear:**
  - `lib/posOptimisticReconciler.ts`
  - `lib/posOrderMutationQueue.ts`
  - `tests/pos-optimistic-reconciler.test.ts`
  - `tests/pos-order-mutation-queue.test.ts`
- **Archivos a modificar:**
  - `src-tauri/src/main.rs` (`LanStore` struct, `ack_pending_ops`, `write_state`, `apply_lan_mutation_inner` y módulo `#[cfg(test)]`)
- **Alcance exacto:**
  1. Implementar `createPendingOrderIntentStore` en `lib/posOptimisticReconciler.ts` (época monotónica `mutationEpoch`, guarda `lanVersion`, `BidirectionalIdAliasMap`, tombstones con TTL de órdenes e ítems, overlays por campo para órdenes/ítems/mesas con `settleUntilMs`, `reconcileIncomingOrdersSnapshot` y rollback exclusivo `4xx`).
  2. Implementar `createPosOrderMutationQueue` en `lib/posOrderMutationQueue.ts` (cola FIFO por `orderKey` canónico con resolución dinámica de alias, `tableLocks` ordenados para operaciones de mesa y coalescencia de deltas `+`/`-`).
  3. Blindar `LanStore::write_state` en `src-tauri/src/main.rs` con `recently_acked_ops` (`12_000 ms`), no-incremento de `lanVersion` cuando el snapshot Cloud no cambia el estado efectivo (cero ping-pong Cloud ↔ LAN) y preservación de `caja_id`/`caja_nombre`/`comandera_origen_id`/`comandera_origen_nombre`/`creado_por_usuario`.
  4. Agregar tests unitarios en Vitest y Rust validando tombstones post-ACK, no-resurrección ante snapshot Cloud atrasado, coalescencia `+`/`+`/`-` y remapeo `temp-* → off-ord-* → uuid`.

---

### `WP-REB-02` — Integración Anti-Rebote Completa en Escritorio (`CAJA_PRINCIPAL`, `CAJA_AUXILIAR`, `COMANDERO_PC`)
- **Archivos a modificar:**
  - `components/pos/PosAppShell.tsx`
  - `hooks/pos/usePosOrderMutations.ts`
  - `hooks/pos/useMenuDelDiaFlow.ts`
  - `pos-desktop/main.tsx` (guarda de `lanSyncSnapshot` en keepalive para no pisar `:4545` si cambió `lanVersion` durante el `GET`)
- **Archivos a crear:**
  - `tests/pos-desktop-zero-bounce.test.ts`
- **Alcance exacto:**
  1. Instanciar `PendingOrderIntentStore` y `PosOrderMutationQueue` en `PosAppShell.tsx` y canalizar **absolutamente todo `setOrdenes` y `setMesas`** (`fetchPosState`, `lanWaitChange`, respuestas de mutación y `SYNC_OUTBOX_BATCH`) a través de `reconcileIncomingOrdersSnapshot`, remapeando atómicamente `ordenActivaId` y `selectedItemId`.
  2. Bloquear `lanSyncSnapshot` en `PosAppShell.tsx:1137` y `pos-desktop/main.tsx:339` cuando hubo mutación local o incremento de `lanVersion` durante el vuelo del `GET /api/pos`, eliminando el refetch LAN prematuro dentro de `executePosAction` (`PosAppShell.tsx:1499-1505, 1603-1609`) cuando la cola tiene operaciones siguientes.
  3. Enrutar las **7 categorías operativas completas** por `PosOrderMutationQueue` + `PendingOrderIntentStore` (Online y Offline):
     - (1) Crear ticket (`handleAbrirMesa`, `handleNuevaVentaMostrador`, `handleCrearDomicilio`, `TOMAR_PEDIDO_CRM_EN_CAJA`).
     - (2) Eliminar/anular ticket (`handleConfirmarCancelarTicket` comandado y no comandado).
     - (3) Agregar ítems (`handleAgregarProducto`, compuestos, `handleAgregarVarios`, `useMenuDelDiaFlow` 4 pasos + `handleAppendMenuDiaNote` con `orderKey` real, Grupos 3 niveles).
     - (4) Quitar/anular ítems (`handleEliminarItem`, `handleConfirmCancelCommanded`, `merge_and_remove_item_id`).
     - (5) `+`/`-` cantidades con lectura del último overlay optimista + coalescencia (`handleCambiarCantidadItem`, `handleAplicarEdicionItem`) y notas (`ACTUALIZAR_NOTA_ITEM`, `ACTUALIZAR_NOTA_ORDEN`).
     - (6) Asignar mesero/domiciliario (`ASIGNAR_MESERO_ORDEN`, `ASIGNAR_DOMICILIARIO_ORDEN`) y cambiar/unir/separar/estado manual de mesa (`CAMBIAR_CANAL_ORDEN`, `UNIR_MESA_CONTIGUA`, `SEPARAR_MESA_CONTIGUA`, `CAMBIAR_ESTADO_MANUAL_MESA` con `tableLocks`).
     - (7) Comandar cocina (`ENVIAR_COMANDA_COCINA`, modal pre-cobro y `ACTUALIZAR_ESTADO_COCINA`) y solicitar precuenta (`SOLICITAR_PRECUENTA`).

---

### `WP-REB-03` — Integración Anti-Rebote Completa en Android APK (`COMANDERO_ANDROID`) + Suite de Estrés
- **Archivos a modificar:**
  - `components/comandero/ComanderoMobileApp.tsx`
  - `components/comandero/ComanderoOrderScreen.tsx`
- **Archivos a crear:**
  - `tests/comandero-zero-bounce-stress.test.ts`
- **Alcance exacto:**
  1. Reemplazar la reconciliación parcial de `ComanderoMobileApp.tsx` por `PendingOrderIntentStore` + `PosOrderMutationQueue`, cubriendo los **9 flujos hoy desprotegidos** (`handleOpenMesa`, `handleCreateParaLlevar`, `addProductDirect`, `handleApplyMenuDiaSurcharge`, `handleAddGroupItems`, `handleCancelUncommandedOrder`, `handleSendComanda`, `handlePrintPrecuenta`, `CAMBIAR_ESTADO_MANUAL_MESA`) además de `+`/`-`, eliminar ítem, notas, mesero y cambio/unión/separación de mesa.
  2. Corregir `ComanderoMobileApp.tsx:409-453` usando `resolveCanonicalOrderId(activeOrdenId)` para que la promoción `temp-* → off-ord-* → uuid` jamás expulse al mesero al mapa de mesas (`setActiveOrdenId(null)` solo si la orden tiene tombstone o dejó de existir tras vencer `settleUntilMs`).
  3. Corregir `handleChangeQty` (`ComanderoMobileApp.tsx:1161`) y controles de `ComanderoOrderScreen.tsx` para acumular deltas rápidos `+`/`-` sobre el último estado optimista con coalescencia en cola.
  4. Crear suite de estrés `tests/comandero-zero-bounce-stress.test.ts` simulando ráfagas de 20 clics `+`/`-`, creación + adición + borrado + promoción `temp-* → lan-* → uuid` con respuestas `GET` desordenadas (100ms..3000ms) Online y Offline verificando **cero reversiones intermedias**.

---

### `WP-REB-04` — Filtro Visual de Tickets en Cajas (Botón Ojo + Control Centralizado `/admin-pos` con Cero SQL)
- **Archivos a crear:**
  - `lib/posCashierTicketFilter.ts`
  - `components/pos/PosTicketVisibilityModal.tsx`
  - `tests/pos-cashier-ticket-filter.test.ts`
- **Archivos a modificar:**
  - `components/pos/types.ts` (exponer `caja_id`, `comandera_origen_id`, `comandera_origen_nombre`, `creado_por_usuario` en `PosOrden` y `ticket_visibility_filter?: CashierTicketVisibilityFilter | null` en `PosCaja`)
  - `lib/posTerminalCapabilities.ts` (`canConfigureTicketVisibilityFilter: isCashRegister`)
  - `lib/posOptimisticEngine.ts` (sellar `caja_id`, `caja_nombre`, `comandera_origen_id`, `comandera_origen_nombre`, `creado_por_usuario` en `createOptimisticOrderBase`)
  - `app/api/admin-pos/cajas/route.ts` (lectura/escritura de `ticket_visibility_filter` en `pos_plantillas_informes.configuracion` con `tipo_base = 'SYS_CAJA_TICKET_VISIBILITY'` + `bumpPosCatalogVersion`)
  - `app/api/pos/cajas/route.ts` y `app/api/pos/route.ts` (hidratar `ticket_visibility_filter` en `cajasCatalogo` e incluirlo en firma ETag `scope=live`)
  - `app/api/informes/route.ts` (excluir `.neq('tipo_base', 'SYS_CAJA_TICKET_VISIBILITY')` del listado de plantillas de informes)
  - `app/admin-pos/page.tsx` (editor visual del preset por caja en pestaña `CAJAS`)
  - `components/pos/PosAppShell.tsx` (Botón `Eye` + badge `Vista filtrada · X de Y` + modal + estado vacío anti-confusión `"Mostrar todos (Y)"` + tracking `sessionCreatedOrderIds`)
- **Alcance exacto:**
  1. Implementar filtro 100% visual sobre los 3 ejes (Terminal origen, Usuario/Mesero/Creador, Canal/CRM) con precedencia `localStorage sesión` > `preset Web de la caja` > `Todos`, sin alterar `ordenesAbiertas` de Corte `Shift+F4` ni el aislamiento por mesero de Comanderas (`WP-PAR-03`).
  2. Validar con tests unitarios en `tests/pos-cashier-ticket-filter.test.ts` las combinaciones multi-eje, detección CRM, auto-inclusión de tickets creados en la caja local, precedencia de 3 niveles y sanitización JSON.

---

### `WP-REB-05` — Rediseño Login Principal + Fix Definitivo de Precuentas desde Comanderas + Cierre con 6 Compuertas
- **Archivos a crear:**
  - `components/auth/ElianaLoginSurface.tsx`
  - `tests/pos-precuenta-routing.test.ts`
  - `tests/eliana-login-surface.test.tsx`
- **Archivos a modificar:**
  - `components/auth/LoginForm.tsx`
  - `pos-desktop/main.tsx` (integrar `ElianaLoginSurface` + usar `executeClaimedRemotePrintJob` en worker keepalive `354-363`)
  - `lib/posHardwareBridge.ts` (`classifyRemotePrintJob`, `executeClaimedRemotePrintJob`, fix `printRawEscPosRemote`, precedencia `PRECUENTA` en `inferPdfCategoryFromTitle`, `estacion: 'PRECUENTA'` en `tryCloudQueueFallback`, metadatos `ticket_type`/`title`/`consecutivo` en `lanRemotePrint`)
  - `lib/posPeripheralManager.ts` (en `resolvePrinterForAction('PRECUENTA')`, priorizar `principalCaja.impresora_recibos_id` y excluir impresoras `COMANDAS_COCINA`)
  - `app/api/pos/comandero-bridge/route.ts` (en `resolveTerminalPrinterRoute('PRECUENTA')`, enrutar a impresora de recibos/caja y jamás a `COMANDAS_COCINA`)
  - `lib/comanderoLanClient.ts` (`printComandaSmart` con `ticketKind: 'COMANDA' | 'PRECUENTA'` enviando `ticket_type`, `title`, `consecutivo` a `:4545/lan/print` y `estacion: 'PRECUENTA'` en cola 4G)
  - `components/comandero/ComanderoMobileApp.tsx` (pasar `ticketKind: 'PRECUENTA'` y evitar doble encolado en `handlePrintPrecuenta`)
  - `components/pos/PosAppShell.tsx` (usar `executeClaimedRemotePrintJob(job, ...)` en consumidor `1145-1153`)
  - `src-tauri/src/main.rs` (`handle_lan_print` `/lan/print`: respetar `ticket_type == "PRECUENTA"`, título `PRECUENTA`, respaldo en carpeta `Precuentas/PRECUENTA_...` e impresora de Caja/Precuentas + tests Rust)
  - `docs/PROJECT_CONTEXT.md` (actualizar mapa arquitectónico manteniéndolo `< 350` líneas)
- **Las 6 Compuertas Obligatorias de Cierre (ejecutar al finalizar `WP-REB-05`):**
  1. **Auditoría de invariantes:** verificar `0` migraciones SQL nuevas, `0` imports `next/*` en rutas compartidas (`lib/*`, `hooks/pos/*`, `components/pos/*`, `components/comandero/*`, `components/admin-pos/*`, `components/auth/ElianaLoginSurface.tsx`), `0` exports no-HTTP en `app/api/**/route.ts`, tests solo en `tests/`, y `docs/PROJECT_CONTEXT.md < 350` líneas.
  2. **TypeScript estricto:** `npx tsc --noEmit`
  3. **Tests unitarios Vitest:** `npm run test:unit`
  4. **Tests unitarios Rust Tauri:** `cargo test --manifest-path src-tauri/Cargo.toml`
  5. **Build Web Next.js:** `npm run build`
  6. **Builds Desktop + Android UI + Check Rust:** `npm run pos:build:ui` + `npm run comandero:build:ui` + `cargo check --manifest-path src-tauri/Cargo.toml`

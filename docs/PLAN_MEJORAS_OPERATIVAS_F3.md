# PLAN DE MEJORAS OPERATIVAS — FASE 3 (AUDITORÍA CARBON → EJECUCIÓN HELIUM MEDIUM)

> **Proyecto:** ELIANA POS / La Finca
> **Fecha de auditoría:** 2026-12-20
> **Referencia base:** `docs/PROJECT_CONTEXT.md` (estado post `WP-OFF-01..07`)
> **Invariante global de empaquetado:** **Cero imports `next/*`** en `lib/*`, `hooks/pos/*`, `components/pos/*` y `components/comandero/*` (compatibilidad estricta con Next.js `14.2.15`, Vite Desktop Tauri `2.0` y Vite Comandero Capacitor Android).

---

## 1. Diagnóstico con Evidencia Exacta de Código (9 Frentes)

### 1.1 Frente #1 — Bug Crítico: Auto-creación de ticket desde Menú del Día (`Proteína + Enter`) no persiste la proteína en el flujo

#### Trazado línea por línea (Auto-creación por insumo vs. creación directa `Shift+Enter`)
1. **Generación actual de UUIDs sin prefijo `opt-ord-`:**
   - En `lib/posOptimisticEngine.ts:18-36` (`generatePosUuid`), desde `WP-OFF-01` todo ticket e ítem optimista nace en `0ms` con un **UUID v4 RFC4122 canónico** (ej. `a3f1c8d0-...`), eliminando por completo los antiguos IDs temporales `opt-ord-*` (como documenta explícitamente el comentario de `lib/posOptimisticEngine.ts:16`).
2. **Camino A — Creación directa de ticket (`Shift+Enter` o botón `+ Nuevo Ticket`):**
   - `hooks/pos/usePosKeyboardNavigation.ts:517-521` invoca `handleNuevaVentaMostrador` (`hooks/pos/usePosOrderMutations.ts:409-460`).
   - Crea la orden vacía (`items: []`) con `newUuid = generatePosUuid()`, fija `activeOrdenIdSyncRef.current = newUuid` y `setOrdenActivaId(newUuid)`. En ese instante `composerState.activeGroupInstanceId` es `null`, por lo que al entrar luego a `Menú del Día -> Proteína`, `ordenActiva?.id` ya existe y no cambia.
3. **Camino B — Auto-creación al escoger `Menú del Día -> Proteína` + `Enter` sin ticket abierto (`ordenActiva === null`):**
   - `hooks/pos/usePosKeyboardNavigation.ts:930-937` dispara `onPickGroupGridIndex` → `components/pos/PosAppShell.tsx:2696-2700` → `handleSelectGroupOption(activeDynamicGroup, opt)` (`PosAppShell.tsx:2511-2554`).
   - `applyComposerOptionPick` (`lib/posGroupComposerEngine.ts:811-865`) genera `groupInstanceId = generatePosUuid()`, construye el ítem con `[Proteína: <elegida>]` en estado `EN_CONSTRUCCION` y retorna `nextState` con `activeGroupInstanceId = groupInstanceId`, `queueInstanceIds = [groupInstanceId]` y `activeCategoryId = <grupo Principio>`.
   - `PosAppShell.tsx:2534` aplica `setComposerState(transition.nextState)` y en la línea `2544` llama `handleInsertarItemsGrupo(transition.mutation.items)` (`hooks/pos/usePosOrderMutations.ts:675-853`).
   - En `usePosOrderMutations.ts:716-735`, al detectar `!targetOrdenId`, crea el ticket optimista con `newOrdUuid = generatePosUuid()` (UUID v4 **sin** prefijo `opt-ord-`), inserta el ítem en `ordenes` y llama `setOrdenActivaId(newOrdUuid)`.
   - **Causa raíz exacta del fallo (siguiente render de `PosAppShell.tsx`):**
     En `components/pos/PosAppShell.tsx:1800-1817`, el `useEffect` sobre `[ordenActiva?.id]` evalúa:
     ```ts
     // PosAppShell.tsx:1805
     const isNewOptimisticCreation = prevId === null && Boolean(nextId?.startsWith('opt-ord-'));
     ```
     Como `nextId` es un UUID v4 real y **no** empieza por `'opt-ord-'`, `isNewOptimisticCreation` da **`false`** y las líneas `1811-1816` ejecutan:
     ```ts
     setComposerState((prev) => ({
       ...prev,
       activeGroupInstanceId: null,
       queueInstanceIds: [],
       manualBacktrackActive: false,
     }));
     ```
   - **Efecto dominó:**
     - `activeGroupItemMatch` (`PosAppShell.tsx:2095-2104`) retorna `null` porque `composerState.activeGroupInstanceId` fue borrado a `null`.
     - `activeGroupSelectionsMap` (`PosAppShell.tsx:2106-2114`) queda vacío `{}` (la proteína deja de aparecer seleccionada en el compositor).
     - Si el usuario intenta escoger un Principio, `applyComposerOptionPick` (`lib/posGroupComposerEngine.ts:685-699`) ve `!activeMatch && grupo.id !== starterGroup.id`, rechaza con `"Elige primero la Proteína para iniciar el Menú del Día"` y devuelve el foco al paso `PROTEINA`. Si vuelve a escoger la proteína, al ser `activeMatch === null`, inserta un **segundo** Menú del Día en el mismo ticket.
4. **Hallazgos colaterales del mismo patrón (`opt-ord-` obsoleto):**
   - `PosAppShell.tsx:2472-2496` (`openCompoundProductInGroups`): sufre el mismo borrado de `composerState` al auto-crear ticket desde **Grupos de 3 niveles** (ej. Bandejas/Cazuelas o atajo `CODx3`) sin ticket abierto.
   - `hooks/pos/useMenuDelDiaFlow.ts:193-204` (`useEffect` del flujo clásico `handlePickMenuDiaProduct`): línea `196` tiene `!prev.startsWith('opt-ord-')`.
   - `hooks/pos/usePosOrderMutations.ts:576, 621, 766, 823, 1108, 1167`: conservan chequeos muertos `startsWith('opt-ord-')` en la reconciliación `realOrd.id !== capturedOrdKey`.

---

### 1.2 Frente #2 — Bug Crítico Offline: Eliminación de ticket comandado colgada en `"Operación Crítica en Curso / Validando autorización..."`

#### Ubicación exacta de los textos y triple causa raíz
- **Overlay visual:** `components/pos/PosAppShell.tsx:7032-7045` renderiza el título `"Operación Crítica en Curso"` (`línea 7040`) y `<p>{mandatoryWaitLabel}</p>` (`línea 7042`) con `className="fixed inset-0 z-[10050] ..."`.
- **Disparador del mensaje:** `hooks/pos/usePosOrderMutations.ts:1528-1535` (`handleConfirmarCancelarTicket`):
  ```ts
  setBusyAction(true);
  setMandatoryWaitLabel('Validando autorización de Supervisor y anulando ticket en cocina...');
  try {
    await orderMutationChainRef.current;
    await executePosAction('ANULAR_ORDEN_COMPLETA', {
      orden_id: targetId,
      motivo: 'Ticket cancelado en caja',
    });
  ```
- **Causa Raíz #1 — Deadlock de apilamiento DOM / `z-index` idéntico (`z-[10050]`):**
  1. `handleConfirmarCancelarTicket` activa `mandatoryWaitLabel` **antes** de invocar `executePosAction('ANULAR_ORDEN_COMPLETA', ...)`.
  2. Dentro de `executePosAction` (`PosAppShell.tsx:1087-1113` o en el `catch` de red `1143`), `ensureSupervisorPinOffline()` evalúa `requiresSupervisorPinOffline('ANULAR_ORDEN_COMPLETA', ...)` (`lib/posApiClient.ts:278-288`) → `true`, y ejecuta `const pin = await requestSupervisorPin(action)` (`PosAppShell.tsx:624-627`), quedando suspendido en `new Promise((resolve) => setSupervisorPrompt({ actionLabel, resolve }))`.
  3. En el árbol JSX de `PosAppShell.tsx`, `<PosSupervisorPinModal>` se renderiza al inicio del contenedor en la **línea `3261`** con `z-[10050]` (`components/pos/PosSupervisorPinModal.tsx:25`), mientras que `{mandatoryWaitLabel && (...)}` se renderiza al final del contenedor en la **línea `7035`**, **también con `z-[10050]`**.
  4. Por orden DOM a igual `z-index`, el overlay `"Operación Crítica en Curso"` **tapa por completo** al modal de PIN e intercepta todos los eventos de puntero/foco. El usuario jamás puede digitar el PIN ni pulsar Cancelar; `requestSupervisorPin` nunca resuelve y la ejecución jamás entra al `finally` (`usePosOrderMutations.ts:1546-1549`).
- **Causa Raíz #2 — Timeout de `7.500 ms` en `Caja Principal` conectada a router LAN sin internet WAN:**
  - En `PosAppShell.tsx:1110`, la vía rápida offline evalúa `if (!navigator.onLine || !isOnline || lanConnected || isLanHostedWeb)`. Cuando el PC está conectado al switch/Wi-Fi LAN local sin salida a internet, `navigator.onLine` es `true`.
  - Además, en `runLanFallback` (`PosAppShell.tsx:1059-1062`), el cambio `setIsOnline(false); setLanConnected(true);` está restringido a `if (posConfig.rolTerminal !== 'PRINCIPAL')`. Por ende, en `PRINCIPAL` `isOnline` queda pegado en `true` y cada acción espera el timeout de `7500ms` de `posFetch('/api/pos', { timeoutMs: 7500 })` (`PosAppShell.tsx:1116-1121`) antes de conmutar a `LanStore :4545`.
- **Causa Raíz #3 — `await fetchPosState('live')` bloqueante tras anular:**
  - En `usePosOrderMutations.ts:1541`, tras `executePosAction`, llama `await fetchPosState('live')` antes de apagar `mandatoryWaitLabel`, provocando otro intento HTTP si `cloudFailureStreakRef.current < 2` (`PosAppShell.tsx:852`), cuando `LanStore :4545` (`src-tauri/src/main.rs:1208, 4784`) ya mutó la orden a `ANULADA` y liberó la mesa localmente en `<15ms`.

---

### 1.3 Mapa de Auditoría para los Frentes #3 al #9

| Frente | Archivos Auditados y Hallazgos Clave |
| :--- | :--- |
| **#3 Domicilios** | `PosAppShell.tsx:6676-6684` muestra el botón `"Crear Ticket Domicilio Ahora (agregar platos primero)"` (`allowEmpty: true`) y `usePosOrderMutations.ts:2383-2391` permite omitir cliente/teléfono/dirección. En `PosAppShell.tsx:1583-1585`, `ordenesDomicilio` filtra solo `o.estado !== 'ANULADA'`, dejando visibles en Despacho (`5317-5413`) los domicilios ya `FACTURADA`. En `usePosOrderMutations.ts:2136-2146` y `src-tauri/src/main.rs:1234-1276, 4850+`, al facturar un domicilio contraentrega falta limpiar `estado_domicilio` de `'EN_DOMICILIO_POR_COBRAR'` a `'ENTREGADO'` de forma optimista y en `LanStore`. |
| **#4 Jugos en Jarra** | `supabase/migrations/20261210120000_requiere_comanda_categorias_y_productos.sql:7-13` puso `requiere_comanda = false` en toda la categoría `'BEBIDAS'` y sus productos. `20261219100000_wp01_comandas_cobro_y_cola_impresion.sql:50-54` (`rpc_pos_enviar_comanda`) y `lib/menuDelDiaClassifier.ts:515-522` evalúan `COALESCE(pv.requiere_comanda, pc.requiere_comanda, ...)`, dando **prioridad a `productos_venta.requiere_comanda`**. Además `rpc_abrir_o_agregar_orden` (`20261205010000...:238`) ya enruta `'JUGO'` a `estacion_comanda = 'BEBIDAS_BAR'`. Basta `UPDATE` SQL puntual sin tocar TS ni Rust. |
| **#5 Tirillas Térmicas** | `lib/posHardwareBridge.ts:161-368` (`formatThermalTicket`) imprime siempre `buildOfficialThermalHeader` incluso en comandas (`línea 162`), e imprime subtotales/impuestos/totales en comandas porque la línea `224` evalúa `if (!isComanda \|\| ticket.total > 0)` y `usePosOrderMutations.ts:1650-1651` envía `total > 0`. En `lib/thermal58Layout.ts:264-266`, `hidePrices` solo oculta precios en comanda si `isUnifiedGroup` o `displaySub === 0`. Títulos actuales dispersos: `'FACTURA DE VENTA POS'` (`usePosOrderMutations.ts:2075`), `'COPIA DE FACTURA POS'` (`PosAppShell.tsx:5967`), `'PREFACTURA'` (`ComanderoMobileApp.tsx:1534`), `'COMPROBANTE DOMICILIO'` (`usePosOrderMutations.ts:1909`), `'CANCELACION EN COCINA'` (`usePosOrderMutations.ts:1377`), y etiqueta `'TOTAL:'` (`posHardwareBridge.ts:332`). |
| **#6 Política Antifraude Cancelación** | `app/api/pos/route.ts:1630-1649` (`ANULAR_ITEM_ORDEN`) y `2549-2553` (`ANULAR_ORDEN_COMPLETA`), junto con `lib/posApiClient.ts:255-289` (`requiresSupervisorPinOffline`), exigen siempre PIN de supervisor cuando hay ítems comandados. Si se anula offline sin PIN bajo nueva política y no se ajusta el backend, `SYNC_OUTBOX_BATCH` (`route.ts:4434-4468`) recibiría `403 SUPERVISOR_REQUIRED` y enviaría la orden a cuarentena tras 5 intentos. `pos_auditoria_eventos` es **inmutable** (`fn_bloquear_modificacion_auditoria` bloquea `UPDATE`/`DELETE`), por lo que `PENDIENTE_REVISION_ADMIN` debe registrarse de forma append-only + columna de estado en `pos_ordenes`/`pos_orden_items` o resolución referenciada sin `UPDATE` sobre `pos_auditoria_eventos`. |
| **#7 Módulo Cartera 2 Columnas** | `components/pos/PosCreditsModal.tsx` es un modal simple sin desglose de tickets/insumos ni reuso de `PosCheckoutModal.tsx`. **Brecha contable detectada:** `src-tauri/src/main.rs:2435` (`apply_abono_credito_on_root`) hace `if metodo != "EFECTIVO" { return; }` (ignora abonos en Datáfono/Transferencia/Mixto y no actualiza `creditosClientes` en RAM/SQLite), y `app/api/pos/route.ts:648-681` + `rpc_calcular_cierre_caja` (`20261202193000...:418-420`) solo contemplan `abonosEfectivoHoy`, omitiendo `abonosDatafonoHoy` y `abonosTransferenciaHoy` en F5 Ventas y en el cuadre de medios electrónicos de Cortes X/Z. |
| **#8 Hover en F5 Ventas** | `components/pos/PosSalesHistoryView.tsx:798-804` aplica únicamente `'hover:bg-zinc-50'` sin borde izquierdo ni cambio tipográfico. En `styles/eliana-pos-editorial.css:86-88` (`LIGHT`: `#FAFAFA` sobre `#FFFFFF`) y `192-196` (`DARK`: `#1D1D24` sobre `#14151B`), el diferencial de luminancia es `< 4%`, haciendo casi imperceptible el `hover` frente al estado `normal`. |
| **#9 Modal Impresión Ventas + Preview** | `PosSalesHistoryView.tsx:550-643` dispara impresión directa con solo 2 opciones (`RESUMIDO`/`DETALLADO` en `lib/posHardwareBridge.ts:1650-1981`), sin vista previa en vivo, sin modos *Ventas por Insumo*, *Ventas por Canal* ni *Ventas por Método de Pago*, sin inclusión explícita de abonos de cartera en el pie financiero y sin switch de visualización de precios con/sin Impoconsumo. |

---

## 2. Script SQL Puntual e Idempotente para Jugos en Jarra (Frente #4)

> **Regla aplicada:** **Cero lógica nueva en TypeScript ni en Rust.**
> Tanto `rpc_pos_enviar_comanda` (`20261219100000_wp01_comandas_cobro_y_cola_impresion.sql:50-54`) como `doesItemRequireKitchenComanda` (`lib/menuDelDiaClassifier.ts:515-522`) y `LanStore` (`src-tauri/src/main.rs`) respetan `productos_venta.requiere_comanda` por encima de `pos_categorias.requiere_comanda`, y `rpc_abrir_o_agregar_orden` ya clasifica cualquier producto con `'JUGO'` hacia `estacion_comanda = 'BEBIDAS_BAR'`. No se activa `pos_categorias` `'BEBIDAS'` globalmente para no comandar gaseosas ni botellas.

```sql
-- ============================================================================
-- HABILITACIÓN PUNTUAL E IDEMPOTENTE DE COMANDA: JUGOS EN JARRA (SUPABASE SQL)
-- No modifica esquema, funciones ni código de aplicación.
-- ============================================================================

-- 1. VERIFICACIÓN PREVIA (inspeccionar coincidencias actuales antes del cambio)
SELECT
  pv.id,
  pv.codigo,
  pv.nombre,
  pv.categoria,
  pv.subcategoria,
  pv.requiere_comanda AS producto_requiere_comanda,
  pc.requiere_comanda AS categoria_requiere_comanda
FROM public.productos_venta pv
LEFT JOIN public.pos_categorias pc
  ON UPPER(BTRIM(pc.nombre)) = UPPER(BTRIM(COALESCE(pv.categoria, '')))
WHERE pv.activo = TRUE
  AND (
    UPPER(BTRIM(COALESCE(pv.categoria, ''))) IN ('JUGOS EN JARRA', 'JUGO EN JARRA', 'JARRAS DE JUGO')
    OR UPPER(BTRIM(COALESCE(pv.subcategoria, ''))) IN ('JUGOS EN JARRA', 'JUGO EN JARRA', 'JARRAS DE JUGO')
    OR (pv.nombre ILIKE '%JUGO%' AND pv.nombre ILIKE '%JARRA%')
    OR pv.nombre ILIKE '%JARRA DE JUGO%'
    OR pv.nombre ILIKE '%JARRA JUGO%'
  )
ORDER BY pv.categoria, pv.nombre;

-- 2. UPDATE IDEMPOTENTE SOBRE CATEGORÍA DEDICADA (solo si existe categoría exclusiva de Jugos en Jarra)
UPDATE public.pos_categorias
SET requiere_comanda = TRUE
WHERE UPPER(BTRIM(nombre)) IN ('JUGOS EN JARRA', 'JUGO EN JARRA', 'JARRAS DE JUGO')
  AND requiere_comanda IS DISTINCT FROM TRUE;

-- 3. UPDATE IDEMPOTENTE SOBRE PRODUCTOS DE VENTA (prioridad canónica sobre categoría BEBIDAS)
UPDATE public.productos_venta
SET requiere_comanda = TRUE
WHERE (
    UPPER(BTRIM(COALESCE(categoria, ''))) IN ('JUGOS EN JARRA', 'JUGO EN JARRA', 'JARRAS DE JUGO')
    OR UPPER(BTRIM(COALESCE(subcategoria, ''))) IN ('JUGOS EN JARRA', 'JUGO EN JARRA', 'JARRAS DE JUGO')
    OR (nombre ILIKE '%JUGO%' AND nombre ILIKE '%JARRA%')
    OR nombre ILIKE '%JARRA DE JUGO%'
    OR nombre ILIKE '%JARRA JUGO%'
  )
  AND requiere_comanda IS DISTINCT FROM TRUE;

-- 4. VERIFICACIÓN POST-UPDATE
SELECT id, codigo, nombre, categoria, subcategoria, requiere_comanda
FROM public.productos_venta
WHERE activo = TRUE
  AND (
    UPPER(BTRIM(COALESCE(categoria, ''))) IN ('JUGOS EN JARRA', 'JUGO EN JARRA', 'JARRAS DE JUGO')
    OR UPPER(BTRIM(COALESCE(subcategoria, ''))) IN ('JUGOS EN JARRA', 'JUGO EN JARRA', 'JARRAS DE JUGO')
    OR (nombre ILIKE '%JUGO%' AND nombre ILIKE '%JARRA%')
    OR nombre ILIKE '%JARRA DE JUGO%'
    OR nombre ILIKE '%JARRA JUGO%'
  )
ORDER BY nombre;
```

---

## 3. Decisiones de Diseño y Dudas Acotadas (Máximo 3, con Default Sensato)

1. **Domicilios cobrados por adelantado (pago inmediato al pedir):**
   - *Duda:* Si un cliente paga el domicilio por transferencia/efectivo antes de despacharlo (`FACTURADA`), al aplicar la regla estricta de mostrar **únicamente pendientes de cobrar** en *Despacho de Domicilios*, la tarjeta saldrá de inmediato hacia `F5 Ventas`.
   - *Default sensato adoptado:* Cumplir estrictamente el requisito (**solo `ABIERTA` y `PRECUENTA` viven en Despacho de Domicilios**; todo ticket cobrado sale al instante de Despacho y pierde el tag `CONTRAENTREGA · POR COBRAR`), guiando la operación de entrega física con la tirilla impresa **`ORDEN DE DESPACHO`**.

2. **Consolidación en `"Ventas por Insumo"` cuando un insumo tuvo precio variable en el día (ej. ajuste F11 Mayoreo o recargo de Menú/Grupo):**
   - *Duda:* El modo *Ventas por Insumo* exige no repetir nunca el mismo insumo y mostrar `cantidad total`, `precio unitario` y `precio total`. ¿Qué mostrar en `precio unitario` si un mismo plato se vendió a dos precios distintos en el día?
   - *Default sensato adoptado:* Agrupar estrictamente sin repetir por clave canónica de producto (`producto_id` o nombre normalizado); si el precio fue uniforme mostrar ese `precio_unitario` exacto, y si varió mostrar el **promedio ponderado redondeado (`ROUND(total / cantidad)`) con marca `*`**, garantizando que la suma de totales por línea cuadre al peso con el total facturado.

3. **Alcance por tipo de caja de la política `CAJA_CON_AUDITORIA`:**
   - *Duda:* En escenarios multicaja (`Caja Principal` + `Caja Secundaria de Facturación` + `Comanderas`), ¿la anulación sin PIN con auditoría aplica solo a `Caja Principal` (`rolTerminal === 'PRINCIPAL'`) o también a `Caja Secundaria`?
   - *Default sensato adoptado:* Restringirlo por defecto a **`Caja Principal` (`rolTerminal === 'PRINCIPAL'` / `es_principal = true`)**, manteniendo bloqueadas las `Comanderas` y pidiendo PIN en `Cajas Secundarias` (con un sub-switch opcional en Configuración POS `"Permitir también en Cajas Secundarias de Facturación"` apagado por defecto).

---

## 4. Plan de Trabajo Atómico para Helium Medium (`WP-F3-01` a `WP-F3-09`)

> **Orden de ejecución:** De mayor urgencia operativa y menor riesgo de regresión hacia módulos estructurales nuevos, cerrando con validación integral de los **6 builds** del ecosistema.

---

### `WP-F3-01` — Fix Crítico Offline (`<200ms`): Desbloqueo de `"Operación Crítica en Curso"` y Anulación Local de Ticket Comandado
- **Frente cubierto:** #2.
- **Dependencias:** Ninguna (prioridad #1).
- **Archivos a tocar:**
  - `components/pos/PosAppShell.tsx`
  - `components/pos/PosSupervisorPinModal.tsx`
  - `hooks/pos/usePosOrderMutations.ts`
  - `tests/posOfflineCancelCommandedTicket.test.ts` (nuevo)
- **Fuera de alcance:** No alterar formato de `SYNC_OUTBOX_BATCH`, cuarentena `WP-OFF-07`, ni RBAC de `Comanderas`.
- **Pasos exactos:**
  1. **Jerarquía DOM y `z-index` libre de deadlock:** En `PosAppShell.tsx`, mover la instancia única de `<PosSupervisorPinModal>` al final absoluto del árbol JSX (después de `mandatoryWaitLabel` en `7032-7045`) y elevar su capa en `PosSupervisorPinModal.tsx` a `z-[10120]` con `priority={90}` en `ElianaModalScope`, ocultando temporalmente el spinner de `mandatoryWaitLabel` mientras `supervisorPrompt !== null`.
  2. **Autorización previa al loader bloqueante:** En `hooks/pos/usePosOrderMutations.ts:1528-1549` (`handleConfirmarCancelarTicket`), solicitar credenciales/confirmación **antes** de encender `setMandatoryWaitLabel(...)`, garantizando `try / finally` incondicional que limpie `setMandatoryWaitLabel(null)` y `setBusyAction(false)`.
  3. **Fast-path Offline en `Caja Principal` (`<200ms`):** En `PosAppShell.tsx:1059-1062` y `1137-1145` (`executePosAction` / `runLanFallback`), cuando falle la red cloud o `isOnline === false`, marcar `setIsOnline(false)` y `setLanConnected(true)` **también cuando `rolTerminal === 'PRINCIPAL'`**, evitando el timeout repetido de `7500ms` en `posFetch` mientras el worker de sincronización detecta el regreso de internet.
  4. **Mutación local inmediata sin `fetchPosState` bloqueante:** Tras éxito en `LanStore :4545` (`res.lan || res.offline`), aplicar de inmediato en memoria `cancelOptimisticUncommandedOrder` / transición a `ANULADA` liberando `mesas`, sin hacer `await fetchPosState('live')` bloqueante sobre la nube caída.
- **Tests obligatorios:**
  - Nuevo test en `tests/posOfflineCancelCommandedTicket.test.ts` verificando resolución `<200ms` con red caída (`navigator.onLine = true` pero fetch rechazado / offline), validación con `verifySupervisorPinOffline` y limpieza garantizada de `mandatoryWaitLabel`.
  - `npx tsc --noEmit`, `npm run test:unit`, `cargo test --manifest-path src-tauri/Cargo.toml`.

---

### `WP-F3-02` — Fix Crítico: Auto-creación de Ticket desde Menú del Día, Grupos de 3 Niveles e Ítems Planos
- **Frente cubierto:** #1.
- **Dependencias:** `WP-F3-01`.
- **Archivos a tocar:**
  - `components/pos/PosAppShell.tsx`
  - `hooks/pos/usePosOrderMutations.ts`
  - `hooks/pos/useMenuDelDiaFlow.ts`
  - `tests/posGroupComposerAutoCreateOrder.test.ts` (nuevo)
- **Fuera de alcance:** No modificar reglas de `lib/menuDelDiaClassifier.ts` ni romper contratos existentes de `tests/menuDelDiaClassifier.test.ts` ni `tests/pos-order-mutations-contracts.test.ts`.
- **Pasos exactos:**
  1. **Preservación de `composerState` en auto-creación UUID v4:** En `PosAppShell.tsx:1800-1817`, reemplazar el chequeo obsoleto `nextId?.startsWith('opt-ord-')` por detección real de auto-creación con grupo activo: si `prevId === null && nextId !== null` y `(ordenActiva?.items || [])` ya contiene la instancia `composerState.activeGroupInstanceId` (o `composerState.queueInstanceIds` coincide con ítems `PENDIENTE` recién insertados en esa orden), **retornar sin resetear `composerState`**. En cambio, si el ticket fue creado vacío con `Shift+Enter` / `+ Nuevo Ticket` / `handleAbrirMesa` (`items.length === 0`), resetear limpiamente `composerState` al paso inicial.
  2. **Paridad en flujo clásico `useMenuDelDiaFlow.ts:193-204`:** Ajustar la guarda de `ordenActivaId` para que la transición `undefined/null -> newUuid` durante `handlePickMenuDiaProduct` conserve `activeMenuGroupIdRef.current`, `activeProteinaItemIdRef.current` y el avance `PROTEINA -> PRINCIPIO`.
  3. **Limpieza de remanentes `opt-ord-` en `usePosOrderMutations.ts`:** En `handleAgregarProducto` (`576, 621`), `handleInsertarItemsGrupo` (`766, 823`), `handleConfirmCompoundProduct` (`1108`) y `handleAgregarVarios` (`1167`), reemplazar `startsWith('opt-ord-')` por reconciliación explícita `if (realOrd?.id && realOrd.id !== capturedOrdKey)` manteniendo el envío del UUID v4 canónico a `ABRIR_O_AGREGAR_ORDEN`.
- **Tests obligatorios:**
  - `tests/posGroupComposerAutoCreateOrder.test.ts`: probar (a) sin ticket abierto → `Menú del Día -> Proteína + Enter` crea 1 ticket, persiste proteína, avanza a `Principio` y al completar no duplica menú; (b) sin ticket abierto → `Grupos 3 niveles` (`1x` y `CODx3`) conserva cola; (c) sin ticket abierto → ítem plano auto-crea y consolida; (d) `Shift+Enter` directo limpia compositor.
  - Ejecutar y pasar intactos `tests/menuDelDiaClassifier.test.ts` y `tests/pos-order-mutations-contracts.test.ts`, más `npx tsc --noEmit` y `npm run test:unit`.

---

### `WP-F3-03` — Domicilios: Datos Obligatorios al Crear y Limpieza Inmediata de Despacho / Tag `CONTRAENTREGA`
- **Frente cubierto:** #3.
- **Dependencias:** `WP-F3-02`.
- **Archivos a tocar:**
  - `components/pos/PosAppShell.tsx`
  - `hooks/pos/usePosOrderMutations.ts`
  - `src-tauri/src/main.rs`
  - `tests/domicilioContraentregaAndTax.test.ts`
- **Fuera de alcance:** Prohibido alterar el cálculo de Impoconsumo 8% sobre `costo_domicilio`, la prohibición de abrir cajón RJ11 en despacho contraentrega y el bloqueo/alerta de Cortes X y Z (`WP-08`).
- **Pasos exactos:**
  1. **Eliminación de creación vacía:** En `PosAppShell.tsx:6676-6684`, eliminar el botón `"Crear Ticket Domicilio Ahora (agregar platos primero)"` y pasar `onClick={() => handleCrearDomicilio()}` en el botón principal. En `usePosOrderMutations.ts:2382-2392`, exigir siempre `cliente_nombre`, `cliente_telefono` y `cliente_direccion` no vacíos al crear, convertir o editar un domicilio (`costo_domicilio` continúa iniciando en `$0` y editable).
  2. **Despacho exclusivo para pendientes de cobro:** En `PosAppShell.tsx:1583-1585`, filtrar `ordenesDomicilio` estrictamente a `o.canal_venta === 'DOMICILIO' && (o.estado === 'ABIERTA' || o.estado === 'PRECUENTA')` para que ningún domicilio cobrado (`FACTURADA` / `DEVUELTA`) ni anulado aparezca en la interfaz de *Despacho de Domicilios* ni en la navegación `domNavMode`.
  3. **Desaparición instantánea de `CONTRAENTREGA · POR COBRAR` al cobrar (Online + Offline):**
     - En `usePosOrderMutations.ts:2135-2147` (`executeConfirmarCobro`), al pasar optimistamente la orden a `estado: 'FACTURADA'`, actualizar `estado_domicilio: o.canal_venta === 'DOMICILIO' ? 'ENTREGADO' : o.estado_domicilio`.
     - En `src-tauri/src/main.rs:1234-1276` y `4850-4915` (`FACTURAR_ORDEN` en `LanStore`), si `canal_venta == "DOMICILIO"` o `estado_domicilio == "EN_DOMICILIO_POR_COBRAR"`, actualizar `estado_domicilio` a `"ENTREGADO"` al facturar en local.
- **Tests obligatorios:**
  - Actualizar `tests/domicilioContraentregaAndTax.test.ts` (incluir cliente/teléfono/dirección desde creación en el test #1, agregar test de rechazo sin datos obligatorios y test de salida inmediata de Despacho + limpieza de `EN_DOMICILIO_POR_COBRAR` tras cobro).
  - `npx tsc --noEmit`, `npm run test:unit`, `cargo test --manifest-path src-tauri/Cargo.toml`.

---

### `WP-F3-04` — Jugos en Jarra: Habilitación SQL Idempotente en Supabase (Cero Código en App)
- **Frente cubierto:** #4.
- **Dependencias:** Ninguna en código (ejecución directa de datos en Supabase).
- **Archivos a tocar:**
  - `supabase/migrations/20261220150000_enable_comanda_jugos_en_jarra.sql` (únicamente si se desea versionar la migración idempotente del bloque de la Sección 2; **cero cambios en `.ts`, `.tsx` o `.rs`**).
- **Fuera de alcance:** Prohibido tocar lógica de comandas en TypeScript, KDS o Rust `LanStore`.
- **Pasos exactos:**
  1. Ejecutar el `SELECT` de verificación de la Sección 2 en Supabase SQL Editor / MCP `execute_sql`.
  2. Ejecutar el `UPDATE` idempotente sobre `public.productos_venta` (y `public.pos_categorias` solo si existe categoría dedicada a Jugos en Jarra, preservando `BEBIDAS` general en `requiere_comanda = false`).
  3. Verificar con el `SELECT` final y refrescar snapshot completo (`scope=full`) en terminales POS para hidratar `requiere_comanda: true` en caché local.
- **Tests obligatorios:**
  - Verificación SQL post-update (`requiere_comanda = true` solo en Jugos en Jarra; gaseosas/aguas siguen en `false`).

---

### `WP-F3-05` — Tirillas Térmicas (`58mm` y `80mm`): Títulos Únicos Colombia, Comanda Ultra-Compacta, `TOTAL A PAGAR` y Propina Voluntaria
- **Frente cubierto:** #5.
- **Dependencias:** `WP-F3-03`.
- **Archivos a tocar:**
  - `lib/posConfig.ts`
  - `lib/thermal58Layout.ts`
  - `lib/posHardwareBridge.ts`
  - `hooks/pos/usePosOrderMutations.ts`
  - `components/pos/PosAppShell.tsx`
  - `components/comandero/ComanderoMobileApp.tsx`
  - `tests/servicioVoluntarioPropina.test.ts`
  - `tests/thermalTicketsColombiaF3.test.ts` (nuevo)
- **Fuera de alcance:** No modificar codificación `CP850` ni comandos ESC/POS/RJ11 en `src-tauri/src/winspool_native.rs`.
- **Pasos exactos:**
  1. **Títulos únicos estrictos (prohibido `/`):**
     - Cobro en caja (`usePosOrderMutations.ts:2075`, reimpresión `PosAppShell.tsx:5967`): **`COMPROBANTE DE PAGO`** (o **`DOCUMENTO EQUIVALENTE ELECTRÓNICO POS`** cuando `cfg.facturacionElectronicaDianActiva === true`, flag booleano futuro en `ElianaPosConfig` con default `false`; en reimpresión usar `subtitulo: 'COPIA'` manteniendo el título único). Pie fijo: `"Documento interno de control - No equivale a factura electrónica"`.
     - Revisión en mesa (`usePosOrderMutations.ts:1768`, `ComanderoMobileApp.tsx:1534`): **`PRECUENTA`**. Pie fijo: `"Detalle de consumo - No válido como factura"`.
     - Envío de domicilio (`usePosOrderMutations.ts:1909`): **`ORDEN DE DESPACHO`** (conservando `subtitulo: '*** COBRO CONTRAENTREGA (PENDIENTE EN CAJA) ***'` cuando esté pendiente de cobro).
     - Cocina / Barra (`usePosOrderMutations.ts:1626, 1679`, `PosAppShell.tsx:5835`, `ComanderoMobileApp.tsx:1417`): **`COMANDA COCINA`** / **`COMANDA BARRA`** / **`COMANDA`** (en reenvío usar `subtitulo: '*** REENVÍO ***'` sin alterar el título).
     - Anulación hacia estación (`usePosOrderMutations.ts:1377`): **`ANULACIÓN DE COMANDA`**.
  2. **Reducción radical de papel en `COMANDA` y `ANULACIÓN DE COMANDA`:**
     - En `lib/posHardwareBridge.ts:161-225`: cuando `isComanda === true`, **omitir `buildOfficialThermalHeader`**, NIT, dirección, teléfono, lema, caja, cajero, precios, subtotales, impuestos, totales y pie comercial (cambiar línea `224` de `if (!isComanda || ticket.total > 0)` a **`if (!isComanda)`**).
     - Imprimir solo cabecera operativa mínima: título de comanda, `MESA X` o canal + consecutivo corto, `Mesero: <nombre> | Hora: HH:mm`, bloque de ítems y `NOTA: <notaGeneral>` si existe.
     - En `lib/thermal58Layout.ts:239-275`: cuando `isComanda === true`, forzar `hidePrices = true` en **todos** los ítems (planos, compuestos y Menú del Día) y omitir sufijos `(+$...)` en opciones, dejando solo cantidades, nombres y notas/modificadores (sopa, principio, nota ítem).
  3. **Etiqueta `TOTAL A PAGAR` y textos exactos de propina voluntaria (`32` y `42` cols):**
     - En `lib/posHardwareBridge.ts:309-334`: usar **`TOTAL A PAGAR:`** como etiqueta explícita del total exigible (conservando en `PRECUENTA` de `SALON_MESA` las líneas `TOTAL CONSUMO:`, `SERV. VOLUNTARIO SUG. (10%):` y `TOTAL CON SERVICIO:` seguidas de `TOTAL A PAGAR:` para mantener compatibilidad con `servicioVoluntarioPropina.test.ts`).
     - En **`PRECUENTA`** (cuando `habilitaPropinas !== false`), insertar bloque envuelto con `centerWrapped` (`32`/`42` cols): `"¿Te gustó nuestro sabor y servicio? Puedes Sumar una Propina Voluntaria"`.
     - En **`COMPROBANTE DE PAGO`** (no anulado ni consumo interno), insertar antes del pie legal: `"¡Gracias por elegirnos! Recuerda que la propina es voluntaria y reconoce el trabajo de nuestro equipo."`.
- **Tests obligatorios:**
  - `tests/thermalTicketsColombiaF3.test.ts`: validar cero `/` en títulos, `<= 32` cols en `58mm` y `<= 42` cols en `80mm`, cero precios/totales/NIT en `COMANDA`, presencia de `TOTAL A PAGAR` y textos exactos de propina y pies legales.
  - `npx tsc --noEmit`, `npm run test:unit`.

---

### `WP-F3-06` — Política Operativa Antifraude (`ESTRICTO_PIN` vs `CAJA_CON_AUDITORIA`) para Cancelación de Comandados
- **Frente cubierto:** #6.
- **Dependencias:** `WP-F3-01`, `WP-F3-05`.
- **Archivos a tocar:**
  - `supabase/migrations/20261220160000_politica_anulacion_comandados_auditoria.sql` (nuevo, aditivo)
  - `lib/posConfig.ts`
  - `lib/posApiClient.ts`
  - `components/pos/types.ts`
  - `components/pos/PosTerminalSettingsModal.tsx` (o sección de ajustes dentro de `PosAppShell.tsx`)
  - `components/pos/PosCancelCommandedItemModal.tsx`
  - `components/pos/PosAppShell.tsx`
  - `components/pos/PosCashCutView.tsx`
  - `hooks/pos/usePosOrderMutations.ts`
  - `app/api/pos/route.ts`
  - `src-tauri/src/main.rs`
  - `tests/posAntifraudCancellationPolicy.test.ts` (nuevo)
- **Fuera de alcance:** Prohibido hacer `UPDATE` o `DELETE` sobre `pos_auditoria_eventos` (respetar trigger inmutable `fn_bloquear_modificacion_auditoria`) y prohibido habilitar anulación de comandados en `Comanderas`.
- **Pasos exactos:**
  1. **Configuración tipada:** Agregar `politicaAnulacionComandados: 'ESTRICTO_PIN' | 'CAJA_CON_AUDITORIA'` en `ElianaPosConfig` (`lib/posConfig.ts`, default `'CAJA_CON_AUDITORIA'`), sincronizada en `lan_node_config.json` y columna opcional `politica_anulacion_comandados TEXT NOT NULL DEFAULT 'CAJA_CON_AUDITORIA'` en `empresa_config`.
  2. **UI de anulación tipificada (ítem y ticket completo comandado):**
     - En `PosCancelCommandedItemModal.tsx` (extendido también para anulación de **ticket completo comandado** desde `PosAppShell.tsx:5665`):
       - Si `isComanderoMode`: mantener bloqueo total.
       - Si `politicaAnulacionComandados === 'ESTRICTO_PIN'` (o caja secundaria sin permiso): exigir motivo + PIN de supervisor.
       - Si `politicaAnulacionComandados === 'CAJA_CON_AUDITORIA'` en `Caja Principal`: ocultar campo PIN, exigir **motivo tipificado obligatorio** (`ERROR_DIGITACION` *"Error de digitación"*, `CLIENTE_DESISTIO` *"Cliente desistió"*, `DEVUELTO_COCINA` *"Devuelto por cocina"*, `COMANDA_DUPLICADA` *"Comanda duplicada"*, `OTRO` *"Otro"* + observación opcional, obligatoria si es *Otro*), y forzar **impresión automática obligatoria** de tirilla **`ANULACIÓN DE COMANDA`** hacia la estación correspondiente.
  3. **Persistencia auditada `PENDIENTE_REVISION_ADMIN` (SQL + API + Rust `LanStore`):**
     - Migración SQL aditiva: agregar `estado_revision TEXT NOT NULL DEFAULT 'NO_REQUIERE'` en `pos_auditoria_eventos` (escrita **en el `INSERT` inicial** con valor `'PENDIENTE_REVISION_ADMIN'` cuando se anula sin PIN, sin requerir jamás `UPDATE` sobre `pos_auditoria_eventos`; para marcar revisado por admin se inserta evento append-only `REVISION_ADMIN_ANULACION` o registro en `pos_anulaciones_revision_admin`).
     - En `lib/posApiClient.ts` (`requiresSupervisorPinOffline`), `src-tauri/src/main.rs` (`LanStore` `ANULAR_ITEM_ORDEN` / `ANULAR_ORDEN_COMPLETA`) y `app/api/pos/route.ts` (`1630-1649` y `2549-2553`, incluyendo ejecución vía `SYNC_OUTBOX_BATCH`): aceptar `modo_autorizacion = 'CAJA_CON_AUDITORIA'` cuando `!isComanderoReq`, el origen sea `Caja Principal` y venga `motivo_codigo` tipificado válido, **evitando cualquier rechazo `403 SUPERVISOR_REQUIRED`** al sincronizar el outbox offline.
  4. **Visibilidad destacada en Corte X y Corte Z:** En `PosCashCutView.tsx`, agregar tarjeta/listado destacado **"Anulaciones de Comanda del Turno (`PENDIENTE_REVISION_ADMIN`)"** mostrando hora, consecutivo/mesa, cajero, insumos anulados, valor afectado y motivo tipificado, e incluir el conteo/total en la tirilla impresa y Excel del Corte X y Corte Z.
- **Tests obligatorios:**
  - `tests/posAntifraudCancellationPolicy.test.ts` + test Rust en `src-tauri/src/main.rs`: validar bloqueo en Comandera, exigencia de PIN en `ESTRICTO_PIN`, paso sin PIN con motivo tipificado + tirilla `ANULACIÓN DE COMANDA` + estado `PENDIENTE_REVISION_ADMIN` en `CAJA_CON_AUDITORIA`, y replay limpio en `SYNC_OUTBOX_BATCH` sin `403`.
  - `npx tsc --noEmit`, `npm run test:unit`, `cargo test --manifest-path src-tauri/Cargo.toml`.

---

### `WP-F3-07` — Módulo Completo de Cartera / Créditos (Vista 2 Columnas en Shell + Cobro de Abonos con `PosCheckoutModal` y Trazabilidad Contable X/Z + F5)
- **Frente cubierto:** #7.
- **Dependencias:** `WP-F3-05`.
- **Archivos a tocar:**
  - `supabase/migrations/20261220170000_cartera_abonos_por_ticket_y_arqueo_multimetodo.sql` (nuevo, aditivo)
  - `components/pos/types.ts`
  - `components/pos/PosCreditsPortfolioView.tsx` (nueva vista integrada en shell, reemplaza uso de `PosCreditsModal.tsx`)
  - `components/pos/PosCheckoutModal.tsx`
  - `components/pos/PosAppShell.tsx`
  - `components/pos/PosSalesHistoryView.tsx`
  - `components/pos/PosCashCutView.tsx`
  - `app/api/pos/route.ts`
  - `src-tauri/src/main.rs`
  - `tests/posCreditsPortfolioAndCashCut.test.ts` (nuevo)
- **Fuera de alcance:** **Prohibido** insertar o sumar abonos de cartera en `ventas_diarias`, `ventas_detalle` o recalcular Impoconsumo 8% (ya causados al facturar el ticket original a crédito).
- **Pasos exactos:**
  1. **Esquema aditivo y RPC de cierre:**
     - Asegurar en `pos_creditos_movimientos` columnas `orden_id UUID NULL REFERENCES pos_ordenes(id)`, `orden_consecutivo TEXT NULL`, `idempotency_key TEXT NULL` (con índice único parcial `WHERE idempotency_key IS NOT NULL` para deduplicación offline).
     - En `rpc_calcular_cierre_caja` y en `app/api/pos/route.ts:635-761`, calcular y retornar `abonos_efectivo`, `abonos_datafono` y `abonos_transferencia` del turno/día desde `pos_creditos_movimientos` (`tipo = 'ABONO'`), manteniendo intacta la fórmula de `efectivo_esperado` y sumando `abonos_datafono` / `abonos_transferencia` al esperado electrónico de Datáfono y Transferencia en el arqueo X/Z.
  2. **Vista de 2 columnas integrada en el Shell (`PosTab = 'CARTERA'`):**
     - En `components/pos/types.ts` agregar `'CARTERA'` a `PosTab` y en `PosAppShell.tsx` renderizar `<PosCreditsPortfolioView>` como pestaña completa del shell (con `flex-1 min-h-0 overflow-hidden` y scroll vertical independiente `flex-1 min-h-0 overflow-y-auto` en ambas columnas).
     - **Columna izquierda:** buscador instantáneo, total cartera pendiente y tarjetas de clientes con créditos activos (saldo total pendiente, cantidad de tickets abiertos con saldo).
     - **Columna derecha:** listado detallado de los tickets a crédito del cliente seleccionado (fecha, consecutivo, mesa/canal, insumos consumidos, valor crédito inicial, historial de abonos aplicados y saldo restante por ticket) + acciones **Registrar Abono**, **Reimprimir Comprobante** y **Reimprimir Recibo de Abono**.
  3. **Cobro de Abonos reutilizando `PosCheckoutModal.tsx`:**
     - Agregar modo `checkoutMode?: 'VENTA_ORDEN' | 'ABONO_CARTERA'` en `PosCheckoutModal.tsx` (con edición opcional del monto a abonar `<= saldoRestante`, default = saldo restante del ticket).
     - En modo `'ABONO_CARTERA'`: **ocultar y bloquear `CREDITO` y `CONSUMO_INTERNO`** (y bloquear pata crédito en `MIXTO`), permitiendo `EFECTIVO` (con cálculo de vueltas a `$50 COP` y apertura de cajón RJ11), `DATAFONO`, `TRANSFERENCIA` y `MIXTO` (`EFECTIVO + DATAFONO + TRANSFERENCIA`), e imprimir tirilla térmica con título único **`COMPROBANTE DE ABONO CARTERA`**.
  4. **Paridad Online + Offline (`LanStore :4545`) y visibilidad en `F5 Ventas` + `Corte X/Z`:**
     - En `app/api/pos/route.ts` (`REGISTRAR_ABONO_CREDITO`) y `src-tauri/src/main.rs` (`apply_abono_credito_on_root`): soportar pagos simples y mixtos desglosados por método (`pagos_abono` / patas positivas), actualizar en tiempo real `creditosClientes`, `abonosCreditoHoy`, `abonosEfectivoHoy`, `abonosDatafonoHoy` y `abonosTransferenciaHoy` en `LanStore`.
     - En `PosSalesHistoryView.tsx` (`F5 Ventas`) y `PosCashCutView.tsx` (`Corte X / Z`): mostrar los abonos de cartera recaudados en el día/turno con su método de pago exacto, sin inflar `Total Ventas Comerciales` ni impuestos.
- **Tests obligatorios:**
  - `tests/posCreditsPortfolioAndCashCut.test.ts` + test Rust en `src-tauri/src/main.rs`: validar bloqueo de `CREDITO` al abonar, abono mixto (Efectivo + Transferencia), cuadre de `efectivoEsperado` + Datáfono/Transferencia en X/Z, cero impacto en `ventas_diarias`/Impoconsumo y paridad `LanStore`.
  - `npx tsc --noEmit`, `npm run test:unit`, `cargo test --manifest-path src-tauri/Cargo.toml`.

---

### `WP-F3-08` — Contraste Visual de Hover en Lista de Tickets (`F5 Ventas`, Tema Claro y Oscuro)
- **Frente cubierto:** #8.
- **Dependencias:** `WP-F3-07`.
- **Archivos a tocar:**
  - `components/pos/PosSalesHistoryView.tsx`
  - `styles/eliana-pos-editorial.css`
- **Fuera de alcance:** No cambiar la geometría recta editorial `1px` ni afectar otras tablas fuera de `F5 Ventas`.
- **Pasos exactos:**
  1. En `components/pos/PosSalesHistoryView.tsx:798-805`, agregar clase semántica `eliana-sales-ticket-row` con `data-row-state={active ? 'selected' : isFocusedRow ? 'focused' : 'normal'}` y `border-l-4` constante para evitar saltos de layout (`1px`/`4px` shift).
  2. En `styles/eliana-pos-editorial.css`, definir reglas explícitas de alto contraste para `LIGHT` y `DARK`:
     - `normal`: fondo superficie base + `border-left-color: transparent`.
     - `hover` (`:hover` sobre `normal`): en `LIGHT` fondo `#EEF6FF` + borde izquierdo `#0284C7` (`sky-600`) + realce de texto primario `#09090B`; en `DARK` fondo `#1E2636` + borde izquierdo `#38BDF8` (`sky-400`) + texto `#FFFFFF`.
     - `focused` (navegación teclado `↑↓`): en `LIGHT` `#F4F4F5` + borde `#18181B`; en `DARK` `#232530` + borde `#E4E4E7`.
     - `selected`: en `LIGHT` `#DBEAFE` (`blue-100`) + borde `#2563EB`; en `DARK` `rgba(37, 99, 235, 0.28)` + borde `#60A5FA`.
- **Tests obligatorios:**
  - `npx tsc --noEmit`, `npm run test:unit`.

---

### `WP-F3-09` — Modal Constructor de Impresión de Ventas con Vista Previa Térmica en Vivo (2 Columnas, 4 Modos, Switch Impoconsumo) y Suite de 6 Builds
- **Frente cubierto:** #9 + Cierre integral Fase 3.
- **Dependencias:** `WP-F3-05`, `WP-F3-07`, `WP-F3-08`.
- **Archivos a tocar:**
  - `lib/posSalesReportEngine.ts` (nuevo motor puro verificable, cero imports React/Next)
  - `components/pos/PosSalesPrintBuilderModal.tsx` (nuevo modal 2 columnas con preview monoespaciado en tiempo real)
  - `components/pos/PosSalesHistoryView.tsx`
  - `lib/posHardwareBridge.ts` (helper de impresión cruda y exportación directa PDF `58mm`/`80mm`)
  - `docs/PROJECT_CONTEXT.md` (actualización final del mapa vivo `< 350` líneas)
  - `tests/posSalesReportEngine.test.ts` (nuevo)
- **Fuera de alcance:** No modificar `rpc_facturar_orden`, ni recalcular ni mutar precios/impuestos persistidos en `pos_ordenes`.
- **Pasos exactos:**
  1. **Motor puro `lib/posSalesReportEngine.ts` (`32` cols para `58mm`, `42` cols para `80mm`):**
     - Implementar generador determinístico para los **4 Modos de Reporte**:
       1. **`POR_CAJA`** con selector `RESUMIDO` (consecutivo, total cobrado, método de pago, recibido y devuelto, sin ítems) vs `DETALLADO` (agrupado por caja: mesero, método de pago, insumos, cantidades, precios, cobrado, recibido, devuelto, descuento y propina).
       2. **`POR_INSUMO`** (consolidado global sin repetir insumo — platos, bebidas, Menús del Día y Grupos como Bandeja Sola: nombre canónico, cantidad total vendida, precio unitario y precio total).
       3. **`POR_CANAL`** (`Salón Mesas`, `Mostrador Para Llevar`, `Domicilios`) con sub-selector: `SOLO_COMPROBANTES` | `COMPROBANTES_CON_DETALLE` | `INSUMOS_VENDIDOS`.
       4. **`POR_METODO_PAGO`** (`Efectivo`, `Datáfono`, `Transferencia`, `Crédito`, `Abonos de Cartera`, `Consumo Interno`) con sub-selector: `COMPROBANTES_Y_VALOR` | `COMPROBANTES_CON_DETALLE` | `INSUMOS_CANTIDADES_Y_TOTAL`.
     - **Switch de visualización de Impoconsumo en precios de insumos (`CON_IMPOCONSUMO` vs `SIN_IMPOCONSUMO_BASE`):**
       - Cuando está en `SIN_IMPOCONSUMO_BASE`, calcula para visualización unitaria y de línea `ROUND(valor / (1 + tarifa/100))` (8% → `/ 1.08`; 0% → sin cambio).
       - **Invariante matemático estricto:** el total cobrado de cada comprobante, el movimiento de dinero por medios de pago, la discriminación fiscal (`Base 8%`, `Impoconsumo 8%`, `Excluido 0%`, `Propina 0%`) y el `TOTAL GENERAL` al pie permanecen **idénticos al peso** con el switch encendido o apagado.
     - **Bloque obligatorio al pie en todas las variantes:** Movimiento de dinero por todos los medios de pago (incluyendo abonos de cartera y devoluciones), discriminación de impuestos (`Base 8%`, `Impoconsumo 8%`, `Excluido 0%`, `Propina 0%`) y `TOTAL GENERAL`.
  2. **Modal de 2 Columnas `PosSalesPrintBuilderModal.tsx`:**
     - **Izquierda (Opciones):** Alcance (Día completo / Turno actual / Filtrados), ancho (`58mm` / `80mm`), selector de los 4 modos, sub-selector de nivel/desglose y switch de Impoconsumo en precios de insumos (con scroll controlado `flex-1 min-h-0 overflow-y-auto`).
     - **Derecha (Vista previa en vivo):** Simulación fiel de tirilla térmica (`32ch` / `42ch` monoespaciada) reactiva en `0ms`, más botones **Imprimir en Térmica** y **Guardar PDF** (descarga PDF formato rollo térmico + archivo automático en Tauri).
  3. **Suite final obligatoria de verificación (6 validaciones / builds + auditoría `next/*`):**
     1. Auditoría estática: verificar `0` imports `next/*` en `lib/*`, `hooks/pos/*`, `components/pos/*` y `components/comandero/*`.
     2. `npx tsc --noEmit` (`npm run typecheck`).
     3. `npm run test:unit` (incluyendo `posSalesReportEngine.test.ts`, invariante del switch Impoconsumo, Menú del Día, Domicilios, Propina, Antifraude y Cartera).
     4. `cargo test --manifest-path src-tauri/Cargo.toml` (tests unitarios e integración de `LanStore` y SQLite `LocalPosDb`).
     5. `npm run build` (Next.js App Router + API Routes).
     6. `npm run pos:build:ui` y `npm run comandero:build:ui` (empaquetados Vite Desktop Tauri + Vite Comandero Android APK, más `cargo check --manifest-path src-tauri/Cargo.toml`).
- **Tests obligatorios:**
  - `tests/posSalesReportEngine.test.ts`: probar los 4 modos y sub-desgloses en `32` y `42` columnas, consolidación sin duplicar insumos en `POR_INSUMO`, inclusión de abonos de cartera en el resumen financiero y prueba de **invarianza exacta** (`totalGeneralWithInc === totalGeneralWithoutInc` y `fiscalBreakdownWithInc === fiscalBreakdownWithoutInc`) al alternar el switch de Impoconsumo.
  - Ejecución completa en verde de la suite de 6 builds anterior.

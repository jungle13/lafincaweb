# Auditoría de Cuota Vercel/Supabase y Plan Quirúrgico `WP-APK-UX-CLEAN-AND-STATUS-01`

> **Modo de ejecución:** SOLO LECTURA (0 archivos de código editados).
> **Fecha de auditoría:** 2026-12-28
> **Módulos inspeccionados:** `components/comandero/ComanderoMobileApp.tsx`, `lib/comanderoLanClient.ts`, `lib/posCloudPollingPolicy.ts`, `lib/posCatalogCache.ts`, `app/api/pos/comandero-bridge/route.ts`, `components/comandero/ComanderoTablesScreen.tsx`, `components/comandero/ComanderoOrderScreen.tsx`, `lib/posSharedOrderCore.ts`, `lib/menuDelDiaClassifier.ts`.

---

## TAREA 1: Auditoría de Consumo Vercel / Supabase (Comanderas Móviles)

### 1.1 Intervalos Reales de Polling: Wi-Fi LAN (`:4545`) vs Datos Móviles (Nube)

Los intervalos están centralizados en `lib/posCloudPollingPolicy.ts` (`L16-L20`, `L118-L137`) y ejecutados en `components/comandero/ComanderoMobileApp.tsx` (`L354-L386`, `L392-L454`, `L547-L550`, `L564-L645`):

| Escenario / Transporte | Constante / Mecanismo | Intervalo Exacto | Destino de Red | Impacto Cloud (Vercel + Supabase) |
| :--- | :--- | :--- | :--- | :--- |
| **Wi-Fi LAN (`LAN_CONNECTED`) — Poll base** | `COMANDERO_POLL_LAN_MS` | **`25,000 ms` (`25 s`)** | `GET http://<hostIp>:4545/lan/state?lite=1` | **`0` invocaciones / `0 B` egress** |
| **Wi-Fi LAN (`LAN_CONNECTED`) — Tiempo real** | `waitComanderoLanChange` (`comanderoLanClient.ts:1013-1047`) | **Long-poll `10,000 ms`** (`<25 ms` al cambiar `lanVersion`) | `GET http://<hostIp>:4545/lan/wait-change?timeout_ms=10000&lite=1` | **`0` invocaciones / `0 B` egress** |
| **Datos Móviles (`CLOUD_CONNECTED`) — Mesero activo** | `COMANDERO_POLL_CLOUD_ACTIVE_MS` (`hasActiveWaiter: true`) | **`12,000 ms` (`12 s` = `300 req/h`)** | `GET /api/pos/comandero-bridge?lite=1` | **1 invocación Vercel + 24 queries PostgREST por ciclo** |
| **Datos Móviles (`CLOUD_CONNECTED`) — Pantalla PIN** | `COMANDERO_POLL_CLOUD_PIN_MS` (`hasActiveWaiter: false`) | **`45,000 ms` (`45 s` = `80 req/h`)** | `GET /api/pos/comandero-bridge?lite=1` | **1 invocación Vercel + 24 queries PostgREST por ciclo** |
| **Sin red / Degradado (`WAITING_ESTABLISHMENT_WIFI` / `RESTAURANT_OFFLINE`)** | `COMANDERO_POLL_OFFLINE_BASE_MS` → `MAX_MS` + `runDegradedProbe` | Backoff **`15 s → 30 s → 60 s → 120 s`** + sonda cada **`15,000 ms`** | `GET /api/pos/comandero-bridge?lite=1` + `GET /api/health` | Sonda `/api/health` (0-SQL) + reintento con tope `120 s` |
| **Chequeo OTA de versión APK** | `verTimer` (`ComanderoMobileApp.tsx:547-550`) | Al montar + cada **`7,200,000 ms` (`2 h`)** | `GET /api/pos/version` | 5 invocaciones/día (0-SQL, lee manifiesto estático) |

> **Nota sobre conmutación LAN → Cloud (`comanderoLanClient.ts:396-402, 533-574`):** Cuando el celular está en Wi-Fi LAN y `GET :4545/lan/state` responde `200 OK`, `fetchComanderoStateSmart` retorna inmediatamente sin tocar Vercel. Solo tras 3 fallos LAN consecutivos con fallback Cloud exitoso aísla LAN por `25,000 ms` (`lanIsolatedUntilMs`) y lanza sondas silenciosas a `:4545/lan/health` para regresar a LAN apenas vuelve el Wi-Fi local.

---

### 1.2 Comportamiento en Pantalla de PIN y Segundo Plano Android

1. **En Pantalla de PIN (`ComanderoPinScreen`, `!activeWaiter`):**
   - **NO se detiene el polling**; reduce su frecuencia de `12 s` a **`45 s`** (`COMANDERO_POLL_CLOUD_PIN_MS = 45_000` en `lib/posCloudPollingPolicy.ts:127-129`).
   - **Caso Standby (`ElianaBrandStandbyScreen`):** Si `isStandby && !activeWaiter` es `true` (atajos físicos `F4` / `Alt+L` en `ComanderoMobileApp.tsx:461-476`), `resolveComanderoPollIntervalMs` retorna **`null` (polling 100% detenido)**. Sin embargo, en uso táctil Android, al pulsar *"Cambiar Mesera / Salir"* (`ComanderoMobileApp.tsx:2736, 2772`) se ejecuta `setIsStandby(false)`, dejando la app en pantalla de PIN con polling activo cada `45 s`.

2. **En Segundo Plano Android (`CapacitorApp` + `visibilitychange`):**
   - **SÍ se detiene por completo el polling Cloud y las sondas de salud.**
   - `ComanderoMobileApp.tsx:332-352` registra ambos eventos:
     - `document.addEventListener('visibilitychange', ...)` → `setDocumentHidden(document.visibilityState === 'hidden')`.
     - `CapacitorApp.addListener('appStateChange', ({ isActive }) => setDocumentHidden(!isActive))`.
   - Cuando `documentHidden === true`:
     - `resolveComanderoPollIntervalMs` devuelve `null` (`lib/posCloudPollingPolicy.ts:120-122`) y el `useEffect` ejecuta `clearInterval(poll)` (`ComanderoMobileApp.tsx:362, 373`).
     - El efecto `runDegradedProbe` (`ComanderoMobileApp.tsx:572`) sale de inmediato (`if (... || documentHidden || ...) return`).
     - El timer de versión APK (`ComanderoMobileApp.tsx:548`) omite el request si `document.visibilityState === 'hidden'`.
   - Al volver a primer plano, refresca una sola vez respetando un cooldown mínimo de `10 s` (`shouldRunFocusRefresh(lastSyncAtRef.current, Date.now(), 10_000)` en `L366`).
   - *(Observación menor sin costo Cloud)*: El bucle `waitComanderoLanChange` (`L393-L454`) solo corre cuando `transportMode === 'LAN_CONNECTED'` y no incluye `documentHidden` en su condición, pero apunta exclusivamente a la IP local `:4545`.

---

### 1.3 Uso de `ETag` / `304 Not Modified` y Consultas Completas vs Delta en `GET /api/pos/comandero-bridge`

1. **Soporte de `ETag` / `304 Not Modified`:**
   - **SÍ existe en `?lite=1`** (que representa `>99%` de los ciclos tras la hidratación inicial):
     - **Cliente (`lib/comanderoLanClient.ts:570-585, 603-623, 672-687`):** Mantiene `cloudBridgeEtagCache` en RAM (hasta 16 terminales), envía `If-None-Match` y ante `HTTP 304` reutiliza `cachedLite.state` (`unchanged: true`).
     - **Servidor (`app/api/pos/comandero-bridge/route.ts:346-374`):** Calcula un `ETag` SHA-1 de 16 caracteres hexadecimales sobre `{ catalogVersion, hasOpenShift, principalOnline, principalIp, mesas, ordenesSig }` y responde `304` sin body cuando coincide con `if-none-match`.
   - **Limitación arquitectónica crítica:** El `ETag` se calcula **después** de ejecutar todas las lecturas a Supabase. Por tanto, el `304` **sí ahorra transferencia Vercel → Celular (plan de datos 4G y Fast Origin Transfer de Vercel)**, pero **NO ahorra invocaciones Serverless en Vercel NI ahorra egress/queries de Base de Datos en Supabase (`Supabase → Vercel`)**.

2. **¿Consulta tablas completas o delta?**
   - **Consulta tablas completas del día (NO usa `rpc_pos_snapshot_delta` ni cursor `p_since`).**
   - En **cada `GET /api/pos/comandero-bridge?lite=1`** (incluso cuando termina respondiendo `304`), el endpoint ejecuta:
     1. `resolveBridgeContext` (`route.ts:63-85`): **3 queries** (`pos_cajas` por `device_id`, `pos_cajas` principal activa y `libro_caja_sesiones` abiertas hoy).
     2. Heartbeat (`route.ts:143-151`): **1 `UPDATE`** en `pos_cajas.ultima_conexion_at` con throttle de `60 s`.
     3. Hidratación completa (`route.ts:153-165`):
        - `pos_mesas`: `SELECT *` de **todas las mesas** del restaurante.
        - `pos_ordenes`: `SELECT *, items:pos_orden_items(*), pagos_detalle:pos_orden_pagos(*)` filtrando `.or('fecha.eq.${todayStr},estado.in.(ABIERTA,PRECUENTA)')`. **Arrastra TODAS las órdenes del día —incluyendo las ya `FACTURADA`, `ANULADA` y `DEVUELTA`— con todos sus ítems (`componentes_compuesto` JSONB incluidos) y desgloses de pago.** A medida que avanza el turno, cada poll descarga 50, 80 o 120 órdenes históricas cerradas del mismo día que la comandera ni siquiera muestra en el mapa de mesas.
     4. `getPosCatalogVersionCached(supabase)` (`lib/posCatalogCache.ts:28, 183-235`): su TTL en memoria es **`CATALOG_VERSION_TTL_MS = 2_000` (`2 s`)**. Como la comandera hace polling cada `12 s` (`> 2 s`), la caché expira entre cada poll y dispara **19 queries PostgREST adicionales** (`empresa_config.updated_at` + `HEAD count=exact` y `SELECT latest LIMIT 1` en 9 tablas de catálogo).
   - **Total por cada poll `lite=1`:** **24 peticiones PostgREST** desde Vercel hacia Supabase.

---

### 1.4 Proyección Mensual (`10 h/día × 30 días = 300 h/mes` en Datos Móviles), Riesgo de Cuota y Optimización `0-SQL`

#### Supuestos de cálculo basados en el código
- **Jornada:** `10 h/día × 30 días = 300 h/mes` en Datos Móviles (`CLOUD_CONNECTED`), app en primer plano.
  - *Perfil Activo Continuo:* `10 h` con mesero logueado (`12 s` = `300 polls/h` → `90,000 polls/mes` por celular).
  - *Perfil Mixto Realista:* `7 h` con mesero logueado (`12 s`) + `3 h` en pantalla PIN (`45 s` = `80 polls/h`) → `70,200 polls/mes` por celular.
- **Operaciones adicionales por celular/mes:** `~3,600` mutaciones `POST` (`~120/día`), `~60` cargas full (`!lite`, `~140 KB` c/u) y `~150` chequeos `/api/pos/version` (`~3,810 req/mes`).
- **Peso promedio de respuesta Supabase → Vercel por poll `lite=1`:**
  - *Volumen moderado (~60 órdenes/día, media de 30 órdenes acumuladas durante el turno):* `~10 KB` (`pos_mesas`) + `~36 KB` (`pos_ordenes` + `items` + `pagos`) + `~6 KB` (contexto + 19 queries `catalogVersion`) ≈ **`52 KB / poll`**.
  - *Volumen medio-alto (~110 órdenes/día con grupos/Menú del Día JSONB, media de 55 órdenes acumuladas):* `~10 KB` + `~72 KB` + `~6 KB` ≈ **`88 KB / poll`**.
- **Cuotas de capa gratuita de referencia:**
  - **Vercel Hobby (Free):** `1,000,000` Function Invocations/mes y `100 GB` Fast Origin Transfer/mes.
  - **Supabase Free:** **`5 GB / mes`** de Database Uncached Egress (+ `5 GB` Cached Egress).

#### Tabla de Proyección Mensual (Datos Móviles 4G Exclusivo)

| Métrica Mensual (300 h/mes) | 1 Celular (Mixto → Activo) | 3 Celulares (Mixto → Activo) | Cuota Plan Gratuito | Nivel de Riesgo |
| :--- | :--- | :--- | :--- | :--- |
| **Invocaciones Vercel** | **`74,010` – `93,810` / mes** (`7.4% – 9.4%`) | **`222,030` – `281,430` / mes** (`22.2% – 28.1%`) | `1,000,000 / mes` | **BAJO - MODERADO** (cabe en Free, pero 3 celulares consumen ~28% sin contar Caja Principal) |
| **Transferencia Vercel → Celular** *(con `304` ~88% hits)* | **`~0.18` – `0.24 GB / mes`** | **`~0.54` – `0.72 GB / mes`** | `100 GB / mes` | **NULO** (`< 1%`) |
| **Queries PostgREST a Supabase** | **`1.69 M` – `2.16 M` queries/mes** | **`5.07 M` – `6.49 M` queries/mes** | Sin tope fijo (CPU/IO compartido) | **MEDIO** (carga innecesaria en pool PostgREST) |
| **Egress Supabase → Vercel** *(Volumen moderado `~52 KB/poll`)* | **`3.55 GB` – `4.53 GB / mes`** (`71% – 91%`) | **`10.65 GB` – `13.58 GB / mes`** (**`213% – 271%`**) | **`5 GB / mes`** | **CRÍTICO EN 3 CELULARES** (y al límite con 1 celular + Caja Desktop) |
| **Egress Supabase → Vercel** *(Volumen medio-alto `~88 KB/poll`)* | **`5.95 GB` – `7.79 GB / mes`** (**`119% – 156%`**) | **`17.85 GB` – `23.39 GB / mes`** (**`357% – 468%`**) | **`5 GB / mes`** | **EXCESO GARANTIZADO** (tanto con 1 como con 3 celulares) |

> **Aclaración operativa fundamental:** Si los celulares operan conectados al **Wi-Fi local del restaurante hablando con `:4545` (`LAN_CONNECTED`)**, su consumo mensual en Vercel y Supabase es **`0` invocaciones y `0 GB` de egress**. El riesgo anterior ocurre **únicamente** cuando operan por Datos Móviles (4G) o Wi-Fi con *AP Isolation* que fuerza fallback permanente a `CLOUD_CONNECTED`.

#### Optimización Mínima `0-SQL` Recomendada (para un paquete futuro de optimización Cloud)
*(No se incluye en `WP-APK-UX-CLEAN-AND-STATUS-01` porque `app/api/pos/comandero-bridge/route.ts` pertenece a la Zona Congelada de este paquete, pero se deja lista para aprobación posterior)*:

1. **Filtrar solo órdenes activas en `?lite=1` (`app/api/pos/comandero-bridge/route.ts:159-163`, `0-SQL`):**
   - Cuando `lite === true`, cambiar `.or('fecha.eq.${todayStr},estado.in.(ABIERTA,PRECUENTA)')` por `.in('estado', ['ABIERTA', 'PRECUENTA'])` y quitar `pagos_detalle:pos_orden_pagos(*)` (la comandera no cobra ni necesita las ~100 órdenes `FACTURADA`s del día en cada poll; *Mis Ventas* ya consulta `/api/pos/mis-movimientos` bajo demanda).
   - **Efecto inmediato:** Reduce el payload Supabase → Vercel de `~52–88 KB/poll` a **`~6–10 KB/poll` (`-85%` egress)**.
2. **Alinear TTL de versión de catálogo y micro-caché `lite=1` (`comandero-bridge/route.ts` + `lib/posCatalogCache.ts`, `0-SQL`):**
   - Invocar `getPosCatalogVersionCached(supabase, null, 30_000)` (TTL `30 s` en vez de `2 s`, o leer únicamente `empresa_config.updated_at` que `bumpPosCatalogVersion` ya actualiza en toda mutación de catálogo), eliminando 19 queries PostgREST repetitivas por poll.
   - Cachear `2,500 ms` en memoria de la instancia Serverless la respuesta `lite=1` para que 3 celulares concurrentes compartan 1 sola lectura a Supabase.
3. **Cadencia adaptativa en cliente (`lib/posCloudPollingPolicy.ts`, `0-SQL`):**
   - Subir `COMANDERO_POLL_CLOUD_ACTIVE_MS` de `12_000` a `20_000` ms y pasar a `Standby` (`null`) tras `3 min` sin actividad en `ComanderoPinScreen`.
   - **Resultado combinado (1 + 2 + 3):** 3 celulares 10 h/día en 4G bajan de **`10.6–23.4 GB/mes`** a **`< 0.9 GB/mes`** (**`-94%` egress Supabase**, dentro del Free Tier con amplio margen).

---

## TAREA 2: Plan Quirúrgico `WP-APK-UX-CLEAN-AND-STATUS-01`

### Restricciones de Aislamiento y Zona Congelada
- **Alcance exclusivo:** Capa UI Comandero Android (`components/comandero/*`) + helper puro aditivo en `lib/posSharedOrderCore.ts` + suite unitaria Vitest.
- **ZONA CONGELADA (0 ediciones):**
  - `src-tauri/*`
  - `components/pos/PosAppShell.tsx`
  - `middleware.ts`
  - `lib/posLanRouting.ts`
  - `lib/posHardwareBridge.ts`
  - `app/api/pos/comandero-bridge/route.ts`
  - `supabase/migrations/*` (**`0-SQL`**)

---

### Diagnóstico Previo del Cálculo Actual de `"COCINA: NUEVO"` y Pendientes (Punto 3.a)

1. **`components/comandero/ComanderoTablesScreen.tsx` (`L658-L676`):**
   - Hoy **no inspecciona `ord.items` ni `requiere_comanda`** (el componente ni siquiera recibe `productos` ni `categorias` por props).
   - Solo lee el campo KDS de cabecera `ord.estado_cocina`:
     - Si `ord.estado_cocina` es `'PENDIENTE'` o `undefined` (ej. mesa recién abierta con 3 platos **sin comandar aún**), **no renderiza ninguna alerta**, ocultando que la mesa está pendiente de enviar a cocina.
     - Al pulsar *Enviar Comanda*, la orden pasa a `estado_cocina = 'NUEVO'` y la tarjeta muestra **`"COCINA: NUEVO"`** indefinidamente (si el restaurante imprime por comanda térmica sin mover tarjetas en KDS, jamás sale de `"COCINA: NUEVO"`).
     - Si el mesero agrega después un plato nuevo que queda `PENDIENTE` en una mesa ya comandada, la tarjeta sigue diciendo `"COCINA: NUEVO"` en lugar de alertar **`"PARCIAL (X pend.)"`**.
2. **`components/comandero/ComanderoOrderScreen.tsx` (`L655-L658`, `L699-L702`, `L1185-L1193`, `L1223-L1227`, `L1401`):**
   - `pendingKitchenItems` (`L655-L658`) sí filtra con `filterOrderKitchenItems(itemsPendientes, productos, categorias)` para abrir el modal de confirmación.
   - **Pero** `totalPendingUnits` (`L699-L702`) suma `itemsPendientes` **sin filtrar `requiere_comanda`**. Consecuencias:
     - Si una mesa ya comandó toda la comida y luego pide 2 gaseosas (`requiere_comanda = false`, que permanecen con `estado_comanda = 'PENDIENTE'`), el botón principal del footer (`L1189`) muestra falsamente **`"Enviar Comanda (2)"`** y el sheet *Resumen de Cuenta* (`L1224`) muestra la alerta ámbar **`"Por enviar a cocina (1)"`**.
3. **`lib/posSharedOrderCore.ts` (`L165-L173`):**
   - `filterOrderKitchenItems` delega en `doesItemRequireKitchenComanda` (`lib/menuDelDiaClassifier.ts:499-522`), que ya excluye rol `LLEVAR`, incluye `PRINCIPIO`/`SOPA`, prioriza `productos_venta.requiere_comanda`, luego `pos_categorias.requiere_comanda` y por último el fallback `BEBIDAS` / `DESECHABLES` / `INSUMOS`.

---

### Descomposición Atómica del Paquete (`plan-atomic`)

#### Sub-tarea 1: Motor puro de estado real de comanda en `lib/posSharedOrderCore.ts`
- **Objetivo:** Incorporar un helper puro, determinístico y 100% libre de React/Next que clasifique cualquier orden según sus ítems comandables reales (`requiere_comanda = true`), ignorando bebidas/gaseosas/desechables e ítems anulados.
- **Archivos exactos a tocar:**
  - `[MODIFICAR]` `lib/posSharedOrderCore.ts`
  - `[NUEVO]` `tests/comanderoKitchenComandaStatus.test.ts`
- **Cambios precisos por archivo:**
  - En `lib/posSharedOrderCore.ts` (aditivo al final del archivo, sin tocar firmas existentes):
    - Exportar tipos `OrderKitchenComandaStatusKind = 'NONE' | 'COMANDADO' | 'PARCIAL' | 'POR_COMANDAR'` y `OrderKitchenComandaStatusSummary`:
      ```ts
      export interface OrderKitchenComandaStatusSummary {
        kind: OrderKitchenComandaStatusKind;
        /** Etiqueta canónica para tarjeta/alerta: "COMANDADO" | "PARCIAL (X pend.)" | "POR COMANDAR (X)" | null */
        badgeLabel: string | null;
        /** true únicamente cuando existen ítems comandables en estado PENDIENTE */
        hasPendingAlert: boolean;
        totalCommandableItems: number;
        pendingCommandableItems: number;
        sentCommandableItems: number;
        pendingCommandableUnits: number;
        sentCommandableUnits: number;
      }
      ```
    - Exportar `evaluateOrderKitchenComandaStatus(items, productos, categorias)`:
      1. Descarta ítems con `estado_comanda === 'ANULADO'`.
      2. Si un ítem trae `categoria` vacía pero `producto_id` existe en `productos`, completa `categoria` en copia efímera desde el catálogo antes de invocar `filterOrderKitchenItems(activeItems, productos, categorias)`.
      3. Separa los ítems comandables en:
         - **Pendientes:** `estado_comanda === 'PENDIENTE'`.
         - **Enviados:** `estado_comanda === 'COMANDADO' || estado_comanda === 'ENTREGADO'` (o `Boolean(comandado_at)`).
      4. Calcula `X = formatPendingQty(pendingCommandableUnits)` (entero exacto si es entero, o hasta 2 decimales limpios; mínimo `pendingCommandableItems` si cantidades fuesen 0) y resuelve las 4 reglas exactas:
         - `totalCommandableItems === 0` (vacía o solo ítems `requiere_comanda = false`) → `{ kind: 'NONE', badgeLabel: null, hasPendingAlert: false }`.
         - `sentCommandableItems > 0 && pendingCommandableItems === 0` → `{ kind: 'COMANDADO', badgeLabel: 'COMANDADO', hasPendingAlert: false }`.
         - `sentCommandableItems > 0 && pendingCommandableItems > 0` → `{ kind: 'PARCIAL', badgeLabel: 'PARCIAL (${X} pend.)', hasPendingAlert: true }`.
         - `sentCommandableItems === 0 && pendingCommandableItems > 0` → `{ kind: 'POR_COMANDAR', badgeLabel: 'POR COMANDAR (${X})', hasPendingAlert: true }`.
  - En `tests/comanderoKitchenComandaStatus.test.ts`: cubrir los 4 estados, órdenes con solo gaseosas/cervezas/desechables, mezcla de platos comandados + gaseosa nueva pendiente (`=> "COMANDADO"`, 0 alerta), mezcla de plato comandado + plato nuevo pendiente (`=> "PARCIAL (X pend.)"`), plato sin enviar + gaseosa (`=> "POR COMANDAR (X)"` contando solo el plato), ítems `ANULADO`s, Menú del Día (`LLEVAR` excluido, `PROTEINA`/`PRINCIPIO`/`SOPA` incluidos) e ítems con `categoria` vacía resuelta vía `productos`/`pos_categorias`.
- **Riesgos de regresión:** Cero. Es una exportación pura nueva; ningún consumidor existente de `lib/posSharedOrderCore.ts` cambia su contrato.

---

#### Sub-tarea 2: Header limpio (`⋮`), retiro de `🔍 Mesa` y badges reales en `ComanderoTablesScreen.tsx`
- **Objetivo:** Despejar la cabecera móvil y la fila de filtros para pantallas Android compactas, y mostrar el estado real de comanda por ítems en las tarjetas de mesa y en *Mis Tickets*.
- **Archivos exactos a tocar:**
  - `[MODIFICAR]` `components/comandero/ComanderoTablesScreen.tsx`
- **Cambios precisos por archivo:**
  1. **Header limpio + Menú único de 3 puntos (`⋮`):**
     - **Izquierda (`min-w-0 flex-1`):** Renderizar `<ElianaBrandLogo mode="full" theme={t.isDark ? 'dark' : 'light'} size="sm" />` completo sin compresión, acompañado del nombre del mesero logueado (`waiter.nombre_cajero`) y el indicador silencioso (`badge.dotClass` + `badge.label`: `En línea` / `Sincronizando` / `Modo local`).
     - **Derecha (`relative shrink-0 flex items-center gap-1.5`):** Mantener el botón azul de OTA (`Actualizar vX.Y.Z`) solo cuando exista actualización disponible, y reemplazar la tira de 7 botones por un único botón **`MoreVertical` (`⋮`, `w-9 h-9`, `aria-label="Menú de opciones"`, `aria-expanded={menuOpen}`)** que despliegue un popover alineado a la derecha (`z-50`, tematizado `LIGHT`/`DARK`) con las 7 acciones e íconos claros:
       1. *Pantalla Cocina (KDS)* (`ChefHat`)
       2. *Mis Ventas* (`FileText`)
       3. *Probar Impresora* (`Printer`, estado `Probando...` si `testingPrint`)
       4. *Refrescar* (`RefreshCw`)
       5. *Ajustes* (`Settings`)
       6. *Tema: Modo Oscuro / Modo Claro* (`Moon` / `Sun`)
       7. *Salir / Cambiar Mesero* (`LogOut`, separado por divisor superior)
     - Cerrar el menú automáticamente al seleccionar una opción, tocar fuera o pulsar `Escape` (bloqueando atajos de flechas de la grilla mientras `menuOpen === true`).
  2. **Retiro del buscador `🔍 Mesa`:**
     - Eliminar el bloque del input `placeholder="Mesa #"` (`L483-L516`), `mesaSearchInputRef`, `mesaQuery` visual y el import `Search` no utilizado.
     - Dejar la fila de filtros con `[TODAS | ASIGNADAS A MÍ | OCUPADAS | LIBRES]` ocupando `flex-1 min-w-0 overflow-x-auto` junto al botón `+ LLEVAR` (`shrink-0`), evitando cortes en pantallas de `360px–412px`.
  3. **Tarjetas de mesa y *Mis Tickets* con estado real de comanda:**
     - Añadir props opcionales `productos?: ProductoVenta[]` y `categorias?: PosCategoria[]` a `ComanderoTablesScreenProps`.
     - Calcular `comandaStatus = evaluateOrderKitchenComandaStatus(ord.items, productos, categorias)` para cada mesa ocupada (y en las tarjetas de la pestaña *Mis Tickets*):
       - `POR_COMANDAR`: badge de alerta ámbar/rojo **`POR COMANDAR (X)`**.
       - `PARCIAL`: badge de alerta ámbar **`PARCIAL (X pend.)`**.
       - `COMANDADO`: si KDS reporta `ord.estado_cocina === 'LISTO'` o `'PREPARANDO'`, conservar `COCINA: ¡LISTO!` / `COCINA: PREPARANDO`; en cualquier otro caso (`'NUEVO'`, `'PENDIENTE'`, `undefined`), mostrar badge esmeralda/azul sereno **`COMANDADO`** (erradicando el confuso `"COCINA: NUEVO"`).
       - `NONE` (solo gaseosas/bebidas/desechables): **no renderizar badge ni alerta de cocina**.
- **Riesgos de regresión:** Verificar que el popover `⋮` no quede recortado por `overflow-hidden` del contenedor raíz (usando posicionamiento `absolute right-0 top-full mt-1 z-50` dentro del `<header>` relativo o backdrop `fixed inset-0 z-40`) y que el scroll vertical `flex-1 overflow-y-auto` de la grilla de mesas permanezca intacto.

---

#### Sub-tarea 3: Consistencia de alertas en `ComanderoOrderScreen.tsx` y paso de catálogos en `ComanderoMobileApp.tsx`
- **Objetivo:** Evitar que gaseosas/bebidas/desechables inflen el contador `"Enviar Comanda (X)"` o disparen el banner `"Por enviar a cocina"` dentro de la orden, y pasar `productos`/`categorias` a `ComanderoTablesScreen`.
- **Archivos exactos a tocar:**
  - `[MODIFICAR]` `components/comandero/ComanderoOrderScreen.tsx`
  - `[MODIFICAR]` `components/comandero/ComanderoMobileApp.tsx`
- **Cambios precisos por archivo:**
  - En `components/comandero/ComanderoMobileApp.tsx` (`L2751-L2787`):
    - Pasar `productos={state.productos}` y `categorias={state.categorias}` a `<ComanderoTablesScreen />`.
  - En `components/comandero/ComanderoOrderScreen.tsx`:
    - Calcular `comandaStatus = useMemo(() => evaluateOrderKitchenComandaStatus(orden.items || [], productos, categorias), [orden.items, productos, categorias])`.
    - En el botón principal del footer (`L1173-L1195`) y en el botón del sheet *Resumen de Cuenta* (`L1389-L1403`):
      - Usar `comandaStatus.pendingCommandableUnits` en lugar de `totalPendingUnits`:
        - Si `comandaStatus.hasPendingAlert` (`POR_COMANDAR` o `PARCIAL`): **`Enviar Comanda (${comandaStatus.pendingCommandableUnits})`**.
        - Si `comandaStatus.kind === 'COMANDADO'`: **`Reenviar Comanda`** (sin alerta pendiente aunque existan bebidas en la cuenta).
        - Si `comandaStatus.kind === 'NONE'` (0 ítems comandables en toda la orden): botón deshabilitado (`disabled`) con etiqueta neutra **`Sin comanda cocina`** (evitando reenvíos vacíos en cuentas de solo bebidas).
    - En el sheet *Resumen de Cuenta* (`L1223-L1227`):
      - Mostrar el encabezado ámbar **`Por comandar en cocina (${comandaStatus.pendingCommandableItems})`** únicamente sobre los ítems pendientes con `requiere_comanda = true`; agrupar los ítems editables con `requiere_comanda = false` (ej. gaseosas/desechables) bajo un encabezado neutro **`Entrega directa · Sin cocina (${directItems.length})`** manteniendo sus controles `+ / - / eliminar`.
- **Riesgos de regresión:** Los ítems no comandables (`estado_comanda === 'PENDIENTE'`, `requiere_comanda = false`) **deben conservar** sus botones `+`, `-` y `Trash2` para que el mesero pueda ajustar cantidades o quitar una gaseosa antes de facturar; solo cambia su agrupación visual y su exclusión del contador de cocina.

---

### 2.4 Lista Cerrada de Archivos, Prueba de `0 Impacto` en Escritorio/LAN y Gates de Verificación

#### Lista Cerrada de Archivos del Paquete (5 archivos)
1. `[MODIFICAR]` `lib/posSharedOrderCore.ts` *(solo adición de `evaluateOrderKitchenComandaStatus` y sus tipos)*
2. `[MODIFICAR]` `components/comandero/ComanderoTablesScreen.tsx` *(header limpio + menú `⋮` + retiro `🔍 Mesa` + badges reales)*
3. `[MODIFICAR]` `components/comandero/ComanderoOrderScreen.tsx` *(contadores y encabezados filtrados por `evaluateOrderKitchenComandaStatus`)*
4. `[MODIFICAR]` `components/comandero/ComanderoMobileApp.tsx` *(paso de `productos` y `categorias` a `ComanderoTablesScreen`)*
5. `[NUEVO]` `tests/comanderoKitchenComandaStatus.test.ts` *(pruebas unitarias determinísticas de los 4 estados y bordes)*

#### Prueba Formal de `0 Impacto` en Escritorio Tauri, Web POS y Bus LAN (`:4545`)
- **Grafo de entrada separado por bundler:**
  - **APK Android (`vite.comandero.config.ts`):** Empaqueta `comandero-apk/main.tsx` → `ComanderoMobileApp.tsx` → `{ ComanderoTablesScreen, ComanderoOrderScreen }`.
  - **Desktop Tauri (`vite.desktop.config.ts`):** Empaqueta `pos-desktop/main.tsx` → `PosAppShell.tsx` / `ElianaDesktopHub.tsx`. Ningún archivo de Desktop ni `app/comandero/page.tsx` (que monta `PosAppShell`) importa `ComanderoMobileApp`, `ComanderoTablesScreen` ni `ComanderoOrderScreen`.
- **Contrato compartido intacto:** `lib/posSharedOrderCore.ts` solo recibe una función pura nueva (`evaluateOrderKitchenComandaStatus`); todas las funciones consumidas por `PosAppShell.tsx` mantienen su firma e implementación byte a byte.
- **Zona congelada verificada:** `0` líneas tocadas en `src-tauri/*`, `PosAppShell.tsx`, `middleware.ts`, `lib/posLanRouting.ts`, `lib/posHardwareBridge.ts`, `app/api/pos/comandero-bridge/route.ts` y `supabase/migrations/*`.

#### Gates de Verificación Obligatorios (al ejecutar el paquete)
1. **Unit Tests (Vitest):**
   - `npx vitest run tests/comanderoKitchenComandaStatus.test.ts tests/posEndToEndEcosystemParity.test.ts`
2. **Verificación estricta de tipos TypeScript:**
   - `npm run typecheck`
3. **Compilación aislada del bundle Comandero Android:**
   - `npm run comandero:build:ui` *(y `npm run comandero:build:apk` cuando se emita el APK final)*

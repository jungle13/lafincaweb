# AUDITORÍA ARQUITECTÓNICA Y PLAN — PARIDAD TOTAL DE TERMINALES (`PRINCIPAL` = `AUXILIAR` + `COMANDERO` POR CAPACIDADES + ANDROID APK) Y AISLAMIENTO ESTRICTO DE TICKETS EN COMANDERAS

**Proyecto:** ELIANA POS / La Finca  
**Arquitecto Autor:** Antigravity Carbon  
**Ejecutor Objetivo:** Helium Medium (`WP-PAR-01` .. `WP-PAR-04`)  
**Referencia Viva:** `docs/PROJECT_CONTEXT.md`  
**Invariantes Duros:**
- **Cero migraciones SQL nuevas.**
- **Cero imports `next/*`** en `lib/*`, `hooks/pos/*`, `components/pos/*`, `components/comandero/*` y `components/admin-pos/*` (compatibilidad estricta con Vite Desktop `pos-desktop/` y Capacitor Android).
- **Cero exports no-HTTP** en `app/api/**/route.ts`.
- **Tests exclusivamente en `tests/`** (prohibido `__tests__/`).
- Preservación intacta de `WP-RES-01..04`, `WP-AUTO-01..04`, `WP-PRT-01..03`, `WP-CAT-01..04` y `WP-BUG-01..02`.

---

## 1. DIAGNÓSTICO FORENSE EXACTO (`archivo:línea`)

> **Nota de auditoría sobre estructura de hooks:** El archivo `hooks/pos/usePosSyncAndOutbox.ts` no existe como módulo independiente en el repositorio; la orquestación de sincronización y drenaje de outbox reside directamente en `components/pos/PosAppShell.tsx:582-1535` apoyada en el motor puro `lib/posOutboxSyncEngine.ts:1-630`.

---

### 1.1 Frente 1 — Error `"Acción POS no reconocida"`, Split-Brain `PRINCIPAL` vs `AUXILIAR` y Brechas en `LanStore :4545` / `/api/pos` / `comandero-bridge`

#### A. Emisor único del error `"Acción POS no reconocida"` y vectores exactos de disparo
1. **Emisor único en todo el codebase:** `app/api/pos/route.ts:6392` (`return NextResponse.json({ success: false, error: 'Acción POS no reconocida' }, { status: 400 });`).  
   *(Otros endpoints devuelven textos distintos: `app/api/pos/comandero-bridge/route.ts:1220` devuelve `'Acción no soportada en puente'` y `app/api/pos/cajas/route.ts:180` devuelve `'Acción no soportada'`).*
2. **Vector Crítico 1 — Acciones emitidas por clientes o aceptadas por `:4545` / `comandero-bridge` que NO existen en `app/api/pos/route.ts`:**
   - `ELIMINAR_ITEM_PENDIENTE`: aceptada en `src-tauri/src/main.rs:2544,7712`, en `app/api/pos/comandero-bridge/route.ts:837` y declarada en `lib/posMultiTerminal.ts:49`, pero **inexistente en `app/api/pos/route.ts`** (en `route.ts:2444` solo existe `ANULAR_ITEM_ORDEN`). Si entra por `SYNC_OUTBOX_BATCH` (`route.ts:5861`) o vía `/api/pos`, cae en `route.ts:6392` (`400 Acción POS no reconocida`).
   - `ACTUALIZAR_CANTIDAD`: aceptada en `src-tauri/src/main.rs:2540,7714`, en `app/api/pos/comandero-bridge/route.ts:553` y declarada en `lib/posMultiTerminal.ts:50`, pero **inexistente en `app/api/pos/route.ts`** (en `route.ts:4208` solo existe `ACTUALIZAR_ITEM_PRECIO_CANTIDAD`).
   - `AVANZAR_KDS_COCINA`: enviada por `components/comandero/ComanderoMobileApp.tsx:1782` vía `sendComanderoOpSmart` (`lib/comanderoLanClient.ts:688`), que postea primero a `POST /lan/action` en `:4545`. En `src-tauri/src/main.rs:7146-8798`, `apply_and_queue_action` **no tiene cláusula de rechazo para acciones desconocidas** y encola ciegamente la operación en `pendingOps` / `sync_outbox` (`main.rs:8767,8778`). Cuando `CAJA_PRINCIPAL` drena `SYNC_OUTBOX_BATCH` hacia `app/api/pos/route.ts:5861`, `route.ts` (que solo reconoce `ACTUALIZAR_ESTADO_COCINA` en `4451`) responde `400 'Acción POS no reconocida'` en `route.ts:6392` y envía la operación a cuarentena.
   - `MARCAR_IMPRESION_REMOTA`: enviada por `pos-desktop/main.tsx:363`, pero **inexistente en `app/api/pos/route.ts`** (`route.ts:5849` solo implementa `CONFIRMAR_IMPRESION_REMOTA`).
   - `ANULAR_ORDEN`: implementada en `src-tauri/src/main.rs:2173,8126`, pero **inexistente en `app/api/pos/route.ts`** (que usa `ANULAR_ORDEN_COMPLETA` en `3866` y `ANULAR_TICKET_FACTURADO` en `4614`).
   - `PROBAR_IMPRESION_TERMINAL`: implementada en `app/api/pos/comandero-bridge/route.ts:1049`, pero **ausente en `app/api/pos/route.ts` y `src-tauri/src/main.rs`** (si un cliente la envía a `:4545`, se encola en `sync_outbox` y falla con `400` en `route.ts:6392`).
3. **Vector Crítico 2 — Split-Brain Cloud vs `LanStore :4545` en `CAJA_SECUNDARIA` (`AUXILIAR`) y falta de fallback ante `HTTP 400` por desfase de servidor (`eliana_pos_server_url`):**
   - En `components/pos/PosAppShell.tsx:1466-1534` (`executePosAction`), cuando `isOnline === true && !lanConnected`, `CAJA_SECUNDARIA` (`AUXILIAR`) **no enruta sus mutaciones por `LanStore :4545` (`effectiveLanHost`)**, sino directamente a `posFetch('/api/pos')` usando `localStorage['eliana_pos_server_url']` (`lib/posApiClient.ts:38,135`, por defecto `https://lafincaweb.vercel.app`).
   - Si el endpoint Cloud configurado en la Auxiliar tiene un despliegue anterior a acciones nuevas (`ACTUALIZAR_ITEM_GRUPO_ORDEN`, `ACTUALIZAR_NOTA_ORDEN`, `APLICAR_RECARGO_MENU_DIA`, `DESPACHAR_DOMICILIO_CONTRAENTREGA`, `SEPARAR_MESA_CONTIGUA`, `CREAR_CLIENTE_POS`), `POST /api/pos` devuelve `HTTP 400 "Acción POS no reconocida"`. Como `isRetriableCloudOutageError` (`lib/posApiClient.ts:862-885`) clasifica `400` como error de negocio **no reintentable**, `executePosAction` (`PosAppShell.tsx:1516,1533`) **no hace fallback a `LanStore :4545`**, lanza el toast `"Acción POS no reconocida"` al cajero y revierte el estado optimista con `fetchPosState('live')` (`hooks/pos/usePosOrderMutations.ts:1009-1010`).

#### B. Causa raíz de la divergencia de totales en `Mesa 10` (`$20.000` vs `$60.000` / `$40.000`) y desincronización de `GRUPOS` / `MENÚ DEL DÍA` (`EN_CONSTRUCCION`)
1. **Split-brain de lectura y `lanWaitChange` apagado en `AUXILIAR` cuando `isOnline === true`:**
   - `PosAppShell.tsx:1006-1007`: `shouldReadLocalLan` exige `(isLanServerRole || lanConnected || !isOnline)` — para `CAJA_SECUNDARIA` con `isOnline === true` y `lanConnected === false`, `shouldReadLocalLan` es **`false`**, por lo que `AUXILIAR` **jamás lee `lanGetState(effectiveLanHost)`** aunque `CAJA_PRINCIPAL` esté activa en la misma subred `:4545`.
   - `PosAppShell.tsx:1237`: `if (!lanConnected && !isLanHostedWeb && isOnline) return;` **apaga por completo el long-polling `lanWaitChange` en `AUXILIAR` y `COMANDERO_PC`** mientras haya internet. Si `PRINCIPAL` opera sobre `:4545` o retiene outbox pendiente (`mustBlockCloud` en `PosAppShell.tsx:1049-1075`, donde `pendingLanCount` solo se consulta en `PRINCIPAL`), `PRINCIPAL` muestra `Mesa 10` en `$60.000` / `$40.000` mientras `AUXILIAR` lee Cloud desfasado en `$20.000`.
2. ** Tres bugs de estado en `LanStore :4545` (`src-tauri/src/main.rs`) para ítems de Grupo / Menú del Día (`EN_CONSTRUCCION`):**
   - **Falta `items` en respuesta de `ABRIR_O_AGREGAR_ORDEN` en `:4545`:** `src-tauri/src/main.rs:7501` devuelve `extra_resp.insert("orden", result_orden)` pero **no incluye `extra_resp.insert("items", ...)`** (a diferencia de `app/api/pos/route.ts` y `comandero-bridge/route.ts:549`). Por ello, en `hooks/pos/usePosOrderMutations.ts:819-838`, `res?.items` llega vacío en modo LAN y `optimisticItemIdMapRef.current[tempItemId] = matched.id` **nunca se registra**, haciendo que `ACTUALIZAR_ITEM_GRUPO_ORDEN` o `ANULAR_ITEM_ORDEN` subsiguientes envíen `item_id` temporal no coincidente con el ID generado en `:4545` (`lan-item-...` en `main.rs:1975`).
   - **`id_map = None` en `apply_update_group_item_on_root`:** en `src-tauri/src/main.rs:7825`, `POST /lan/action` invoca `apply_update_group_item_on_root(&mut root, &op_json, None)` pasando `None` en vez de `Some(&persisted_id_map)`. Si `orden_id` o `item_id` fue remapeado tras sincronizar con Cloud, `:4545` no encuentra el ítem y deja el borrador `EN_CONSTRUCCION` congelado en su precio base (`$20.000`).
   - **Búsqueda incompleta de `group_instance_id` en `apply_update_group_item_on_root`:** `src-tauri/src/main.rs:6226-6239` solo inspecciona `c.get("group_instance_id")` dentro de `componentes_json`, mientras que `item_group_instance_id` (`main.rs:1294-1325`) soporta tanto `item.group_instance_id` directo como `opcion` serializada en JSON.
   - **Consolidación no atómica en dos mutaciones separadas:** `hooks/pos/usePosOrderMutations.ts:966-977` y `components/comandero/ComanderoMobileApp.tsx:1027-1037` consolidan grupos idénticos disparando dos requests independientes (`ACTUALIZAR_ITEM_PRECIO_CANTIDAD` + `ANULAR_ITEM_ORDEN`); si el segundo falla o compite con un snapshot intermedio, el ítem queda duplicado (`$40.000` -> `$60.000`).

#### C. Matriz Completa de Paridad de Acciones POS

| Acción POS | Emisor(es) UI / Hooks | `POST /api/pos` (`route.ts`) | `LanStore :4545` (`main.rs`) | `comandero-bridge` (`route.ts`) | Brecha / Riesgo Detectado |
| :--- | :--- | :---: | :---: | :---: | :--- |
| `ABRIR_O_AGREGAR_ORDEN` | `usePosOrderMutations`, `ComanderoMobileApp` | ✅ `1603` | ⚠️ `1887, 7458` | ✅ `346` | `:4545` (`7501`) no retorna `items` para mapear IDs optimistas. |
| `ACTUALIZAR_ITEM_GRUPO_ORDEN` | `usePosOrderMutations:980`, `ComanderoMobileApp:1040` | ✅ `2321` | ⚠️ `2788, 7824` | ✅ `739` | `:4545` (`7825`) pasa `id_map = None` y no usa `item_group_instance_id`. |
| `ACTUALIZAR_ITEM_PRECIO_CANTIDAD` | `usePosOrderMutations:966,1338` | ✅ `4208` | ✅ `2540, 7714` | ✅ `553` | OK si `item_id` está mapeado. |
| `ACTUALIZAR_CANTIDAD` | `ComanderoMobileApp:1182`, `posMultiTerminal:50` | ❌ **FALTA** | ✅ `2540, 7714` | ✅ `553` | Si `:4545` lo reenvía en `SYNC_OUTBOX_BATCH`, `route.ts:6392` lanza `400 Acción POS no reconocida`. |
| `ANULAR_ITEM_ORDEN` | `usePosOrderMutations:974,1515,1587` | ✅ `2444` | ✅ `2543, 7712` | ✅ `837` | OK. |
| `ELIMINAR_ITEM_PENDIENTE` | `ComanderoMobileApp:1221`, `posMultiTerminal:49` | ❌ **FALTA** | ✅ `2544, 7712` | ✅ `837` | Falla en `route.ts:6392` al drenar outbox de `:4545` a Cloud. |
| `ACTUALIZAR_NOTA_ITEM` | `PosAppShell:7753`, `usePosOrderMutations:1264`, `ComanderoMobileApp:1244` | ✅ `4163` | ✅ `2541, 7715` | ✅ `668` | OK. |
| `ACTUALIZAR_NOTA_ORDEN` | `PosAppShell:7632`, `ComanderoMobileApp:1272` | ✅ `4184` | ✅ `2780, 7796` | ✅ `705` | Falla con `400` en `AUXILIAR` si Cloud URL está desactualizada sin fallback LAN. |
| `APLICAR_RECARGO_MENU_DIA` | `useMenuDelDiaFlow:350` | ✅ `2237` | ✅ `2542, 7716` | ❌ N/A | Ausente en `comandero-bridge` si Comandero usa recargo legacy. |
| `ENVIAR_COMANDA_COCINA` | `usePosOrderMutations:1765`, `ComanderoMobileApp:1399` | ✅ `2084` | ✅ `2322, 7516` | ✅ `890` | OK. |
| `SOLICITAR_PRECUENTA` | `usePosOrderMutations:1966`, `ComanderoMobileApp:1487` | ✅ `2605` | ✅ `2661, 7786` | ✅ `957` | OK. |
| `ENCOLAR_IMPRESION_COMANDA` | `usePosOrderMutations:1747,1988` | ✅ `5826` | ❌ **FALTA** | ❌ `(interno)` | `:4545` lo encola sin handler local (`main.rs:8767`). |
| `CONFIRMAR_IMPRESION_REMOTA` | `PosAppShell:1828` | ✅ `5849` | ❌ **FALTA** | ❌ N/A | No limpia cola local en `:4545`. |
| `MARCAR_IMPRESION_REMOTA` | `pos-desktop/main.tsx:363` | ❌ **FALTA** | ❌ **FALTA** | ❌ N/A | Dispara `400 Acción POS no reconocida` en `route.ts:6392` cada vez que `pos-desktop` imprime trabajo remoto. |
| `PROBAR_IMPRESION_TERMINAL` | Diagnóstico Comandero | ❌ **FALTA** | ❌ **FALTA** | ✅ `1049` | Si pasa por `:4545`, contamina `sync_outbox` y falla en `route.ts:6392`. |
| `ACTUALIZAR_ESTADO_COCINA` | `PosAppShell:7074,7094` | ✅ `4451` | ✅ `2434, 7642` | ❌ **FALTA** | OK en Desktop; Android usa nombre distinto abajo. |
| `AVANZAR_KDS_COCINA` | `ComanderoMobileApp:1782` | ❌ **FALTA** | ❌ **ENCOLA CIEGO** | ✅ `1174` | `:4545` lo guarda en `sync_outbox` y `route.ts:6392` lo rechaza con `400 Acción POS no reconocida`. |
| `ANULAR_ORDEN_COMPLETA` | `usePosOrderMutations:1656,1695`, `ComanderoMobileApp:1572,1637` | ✅ `3866` | ✅ `2173, 8127` | ✅ `1117` | OK. |
| `ANULAR_ORDEN` | Legacy `:4545` | ❌ **FALTA** | ✅ `2173, 8126` | ❌ N/A | Alias faltante en `route.ts:3866`. |
| `CAMBIAR_CANAL_ORDEN` | `usePosOrderMutations:1174,1218,2053,2108`, `ComanderoMobileApp:1686` | ✅ `5062` | ✅ `2858, 7831` | ⛔ `1095` (`403`) | `ComanderoOrderScreen:1813` y `ComanderoMobileApp:1681` mantienen código muerto/prohibido. |
| `UNIR_MESA_CONTIGUA` | `usePosOrderMutations:2169`, `ComanderoMobileApp:1706` | ✅ `5194` | ✅ `2859, 7936` | ⛔ `1106` (`403`) | Prohibido en `comandero-bridge` pero presente en handlers móviles. |
| `SEPARAR_MESA_CONTIGUA` | `usePosOrderMutations:2227` | ✅ `5341` | ✅ `2860, 8031` | ❌ **FALTA** | Consistente solo para Caja (`PRINCIPAL` y `AUXILIAR`). |
| `ESTADO_MANUAL_MESA` | `PosAppShell:7456` | ✅ `3987` | ✅ `2861, 8199` | ❌ N/A | OK en Cajas. |
| `ASIGNAR_MESERO_ORDEN` | `PosAppShell:7590` | ✅ `5033` | ✅ `2779, 8222` | ❌ N/A | OK en Cajas. |
| `ASIGNAR_DOMICILIARIO_ORDEN` | `usePosOrderMutations:2902` | ✅ `5514` | ✅ `2862, 8241` | ❌ N/A | OK en Cajas. |
| `MARCAR_DOMICILIO_ENTREGADO` | `PosAppShell:6655` | ✅ `5540` | ✅ `2863, 8262` | ❌ N/A | OK en Cajas. |
| `DESPACHAR_DOMICILIO_CONTRAENTREGA` | `usePosOrderMutations:2412` | ✅ `2773` | ✅ `2704, 8282` | ❌ N/A | OK en Cajas. |
| `FACTURAR_ORDEN` | `usePosOrderMutations:2513` | ✅ `2888` | ✅ `2024, 7561` | ⛔ (Solo Caja) | OK en Cajas (`PRINCIPAL` y `AUXILIAR`). |
| `ANULAR_TICKET_FACTURADO` / `DEVOLUCION_PARCIAL_TICKET` | `PosAppShell:6808,6849` | ✅ `4614, 4743` | ✅ `2866-67, 8396, 8459` | ⛔ (Solo Caja) | OK en Cajas. |
| `ABRIR_TURNO_CAJA` / `CERRAR_TURNO_CAJA` / `REABRIR_JORNADA_ADMIN` | `usePosShiftAndHardware:556,645,761` | ✅ `1319, 1482, 1559` | ✅ `2868-69, 7180, 7385, 7428` | ⛔ (Solo Caja) | OK en Cajas. |
| `MOVIMIENTO_FLUJO_CAJA` / `REGISTRAR_EVENTO_TURNO` / `REGISTRAR_ABONO_CREDITO` | `usePosShiftAndHardware`, `PosAppShell:6952` | ✅ `3506, 4059, 3691` | ✅ `2864-65, 8343, 8539, 8566` | ⛔ (Solo Caja) | OK en Cajas. |
| `CREAR_CLIENTE_POS` / `ACTUALIZAR_CLIENTE_POS` / `ELIMINAR_CLIENTE_POS` | `PosAppShell:6919`, `PosClientsModuleView` | ✅ `5566, 5667, 5762` | ✅ `2870-72, 8620, 8686, 8735` | ❌ N/A | OK en Cajas. |
| `GUARDAR_PRODUCTO_POS` / `ELIMINAR_PRODUCTO_POS` / `AJUSTAR_INVENTARIO_POS` / `GUARDAR_COMPUESTO_PRODUCTO` / `GUARDAR_SUGERENCIA_MENU_DIA` / `GUARDAR_OPCIONES_MENU_DIA` / `GUARDAR_GRUPO_CONFIGURABLE` / `CONVERTIR_O_REVERTIR_GRUPO` / `TOMAR_PEDIDO_CRM_EN_CAJA` | Módulos Admin/Catálogo/CRM en `PosAppShell` | ✅ `3280..5813` | ❌ **ENCOLA SIN APLICAR** | ❌ N/A | Si se ejecutan contra `:4545`, `main.rs:8767` no muta `snapshot_json` ni valida payload. |

---

### 1.2 Frente 2 — Fuga de Tickets Ajenos en Comanderas (`LUCERO` viendo abierto por defecto `Mesa 10` de `MARIA`) y Agujeros en Modo Solo Lectura

#### A. Causa exacta de la fuga en Comandera de Escritorio (`components/pos/PosAppShell.tsx`)
1. **`ordenesAbiertas` mezcla todos los meseros (`PosAppShell.tsx:2122-2125`):** filtra únicamente `o.estado === 'ABIERTA' || o.estado === 'PRECUENTA'`, sin distinguir titularidad.
2. **Auto-selección ciega de `ordenesAbiertas[0]` (`PosAppShell.tsx:2134-2137` y `2141-2146`):**
   - Línea `2135`: `ordenesAbiertas.find((o) => o.id === ordenActivaId) || ordenesAbiertas[0] || null;`
   - Líneas `2141-2146`: `if (!ordenActivaId && ordenesAbiertas.length > 0) { activeOrdenIdSyncRef.current = ordenesAbiertas[0].id; setOrdenActivaId(ordenesAbiertas[0].id); }`  
   Cuando `LUCERO` inicia sesión sin tickets propios (`ordenActivaId === null`), este `useEffect` toma `ordenesAbiertas[0]` (`Mesa 10` de `MARIA`) y la fija como `ordenActivaId` permanente.
3. **Inyección del ticket auto-seleccionado en la barra superior (`PosAppShell.tsx:2221-2232`):**
   - Línea `2229`: `if (ordenActiva && !owned.some((o) => o.id === ordenActiva.id)) return [ordenActiva, ...owned];`  
   Esta regla pensada para cuando el mesero consulta una mesa desde `F2` termina inyectando el `ordenesAbiertas[0]` auto-seleccionado en `2144`, haciendo que `Mesa 10` de `MARIA` aparezca abierta por defecto en la barra de `LUCERO`.
4. **Tres fugas adicionales de titularidad:**
   - `lib/posMultiTerminal.ts:60-76` (`isOrderOwnedByWaiter`): devuelve `true` si `isAdmin === true` (línea `62`) o si `!owner` (`mesero_nombre` y `creado_por_usuario` vacíos, ej. un pedido de `Mostrador` abierto en Caja donde solo existe `cajero_nombre`, línea `73`). Esto contamina `filterOwnedOpenOrders` (`lib/posMultiTerminal.ts:114-124`) en toda Comandera donde ingrese un usuario con permiso admin o existan órdenes de mostrador sin mesero.
   - `PosAppShell.tsx:2775-2792` (`handleCambiarTicketDireccion` — navegación con flechas entre tickets): itera sobre `ordenesAbiertas` (todos los meseros) en lugar de `ordenesAbiertasStrip`.
   - `PosAppShell.tsx:3952-3956` (`handleCloseUserSessionOnly`) y `hooks/pos/usePosKeyboardNavigation.ts:418-419`: al cerrar sesión de mesero (`setActiveWaiter(null)`), **no limpian `ordenActivaId`, `activeOrdenIdSyncRef.current` ni `explicitForeignPreviewOrderId`**, heredando el ticket del mesero saliente al siguiente mesero.

#### B. Estado actual en Comandera Android APK (`components/comandero/*`)
- `ComanderoTablesScreen.tsx:249-256`: la pestaña `"Mis órdenes"` usa `filterOwnedOpenOrders(ordenesAbiertas, operario.nombre, isAdmin)` -> hereda el bug de `lib/posMultiTerminal.ts:62,73` (si `isAdmin` es `true` o una orden no tiene `mesero_nombre`/`creado_por_usuario`, aparece en `"Mis órdenes"`).
- `ComanderoMobileApp.tsx:788-817`: aunque al abrir mesa ajena desde el mapa activa `isActiveOrderForeign` (`789`), en `ComanderoOrderScreen.tsx:801-817` el banner `"MODO SOLO LECTURA"` **no tiene botón explícito `"Cerrar vista"`** y deja visibles la barra de búsqueda (`890-927`), las pestañas `TODAS / MENÚ DEL DÍA / GRUPOS` (`929-959`), el modal de `Nota Ticket` (el botón del header que abre `showOrderNoteSheet` en `744-755` sigue clickeable aunque `Guardar` esté deshabilitado en `1584`) y el selector `showMobilePrincipioPicker` (`1628`).

#### C. Controles destructivos/escritura NO bloqueados y colisión `F6` cuando `isForeignComanderoOrder === true` en Desktop (`PosAppShell.tsx`)
1. **Botón `Borrar Art. (DEL)` (`PosAppShell.tsx:5131-5139`):** `disabled: !selectedItemId` (falta `|| !capabilities.canMutateActiveTicket`).
2. **Botón `Eliminar (SHIFT+DEL)` ticket completo:** tanto en barra móvil (`PosAppShell.tsx:5450-5457`) como en footer desktop (`PosAppShell.tsx:6133`) tiene `disabled={!ordenActiva || busyAction}` sin bloquear `isForeignComanderoOrder`.
3. **Controles por fila de ítem en el ticket (`PosAppShell.tsx:5604, 5614, 5624, 5641` y `5804, 5808, 5827, 5841`):** botones `-`, `+`, `Nota` (lápiz) y `Trash2` (eliminar ítem) permanecen activos; además, en `hooks/pos/usePosOrderMutations.ts:1293` (`handleCambiarCantidadItem`) y `1468` (`handleAnularItem`), y en `PosAppShell.tsx:7726` (`ACTUALIZAR_NOTA_ITEM`), **faltan guardas `if (!capabilities.canMutateActiveTicket) return;`**.
4. **Buscador superior `Agregar (ENTER)` (`PosAppShell.tsx:5006-5079`) y panel derecho de Catálogo / Menú del Día / Grupos (`5868-6050`):** siguen habilitados visualmente en lugar de mostrar bloqueo limpio de Solo Lectura con acción `"Cerrar vista"`.
5. **Colisión de doble botón `F6` en Footer de Comandero (`PosAppShell.tsx:6113-6119` vs `6150-6158`) + atajo físico `F6` (`usePosKeyboardNavigation.ts:479-487`):**
   - En `PosAppShell.tsx:6113-6119` se renderiza a la izquierda `[F6 Comandar]` **activo** (`disabled={!ordenActiva || itemsActivos.length === 0 || busyAction}` — ¡sin `isForeignComanderoOrder`!), mientras a la derecha (`6150-6158`) se renderiza simultáneamente `[F6 Solo Lectura / Enviar Comanda]` deshabilitado.
   - En `hooks/pos/usePosKeyboardNavigation.ts:479-487`, presionar la tecla física `F6` ejecuta `handleEnviarComanda(false)` sin verificar `isForeignComanderoOrder`.

---

### 1.3 Frente 3 — Divergencias de Arquitectura, Estabilidad, Usabilidad y Diseño entre Terminales

1. **Botones duplicados en Header de `COMANDERO_SALON` (`PosAppShell.tsx`):**
   - **Doble `Cerrar Sesión` simultáneo:** `PosAppShell.tsx:4701-4714` renderiza `[F4 Cerrar Sesión]` y `PosAppShell.tsx:4807-4818` renderiza `[ALT+L Cerrar Sesión]` en la misma barra superior cuando `isComanderoMode === true`, además de `[Salir]` en `4820` (que en `pos-desktop/main.tsx:552-556` invoca `clearTerminalBinding()`, corriendo el riesgo de desvincular la terminal).
   - **Doble botón `Actualizar v...`:** `PosAppShell.tsx:4729-4752` y `PosAppShell.tsx:4791-4805` renderizan dos botones de actualización OTA duplicados en el mismo header cuando `isStandaloneDesktop && hasPendingUpdate`.
2. **Condicionales dispersos que rompen la identidad 100% `CAJA_PRINCIPAL` = `CAJA_SECUNDARIA` (`AUXILIAR`):**
   - **Sincronización LAN en tiempo real y lectura coherente (`PosAppShell.tsx:1006-1007, 1129-1136, 1237, 1314-1317`):** `AUXILIAR` no usa `LanStore :4545` como bus local primario cuando `effectiveLanHost` está disponible en la LAN; espera 2 fallos Cloud consecutivos para activar `lanConnected`, tiene `lanWaitChange` apagado cuando `isOnline === true`, y no espeja actualizaciones calientes de catálogo hacia `:4545`.
   - **Política de anulación con auditoría (`lib/posConfig.ts` / `lib/posApiClient.ts:608-613` / `PosTerminalSettingsModal.tsx:384,398`):** `canCancelCommandedWithAudit` discrimina `SECUNDARIA` frente a `PRINCIPAL` salvo flag separado `permitirAnulacionAuditoriaEnSecundaria`, rompiendo la regla de paridad 100% entre cajas.
   - **Corte de caja y consolidado (`PosAppShell.tsx:6745-6749`):** `canViewAllCajas` exige `posConfig.rolTerminal === 'PRINCIPAL'` además del permiso de usuario, impidiendo a un Administrador ver el consolidado multicaja desde una `CAJA_SECUNDARIA`.
   - **Descubrimiento automático de impresoras LAN `:9100` (`lib/posPeripheralManager.ts:644`):** `params.rolTerminal === 'PRINCIPAL' ? scanLanPrinters() : Promise.resolve([])` bloquea el escaneo `:9100` en `CAJA_SECUNDARIA`.
   - **Indicador silencioso de 3 estados (`lib/posSyncDiagnostics.ts:60-66`):** el tooltip de `'LOCAL'` tiene texto fijo `"Trabajando en Caja Principal..."` incluso cuando corre en `CAJA_SECUNDARIA` o `COMANDERO_SALON`.
3. **Pasos fantasma en `useMenuDelDiaFlow` y `composerState` (`GRUPOS` / `MENÚ DEL DÍA`):**
   - `hooks/pos/useMenuDelDiaFlow.ts:193-206`: solo resetea cuando cambia el string `ordenActivaId`, pero **no** cuando: (a) todos los ítems pendientes del `activeMenuGroupIdRef` desaparecen (anulados localmente o por snapshot `:4545`), (b) la orden pasa a comandada/facturada/anulada, o (c) cambia el mesero activo en Comandera.
   - `components/pos/PosAppShell.tsx:2639-2644`: al cambiar `ordenActiva?.id`, `setComposerState` limpia `activeGroupInstanceId` y `queueInstanceIds`, pero **deja sucios `activeGroupProductId`, `activeCategoryId`, `rootTab` y `catFiltro` (`'GRUPOS'` / `'MENÚ DEL DÍA'`)**, arrastrando pasos abiertos de un ticket anterior al nuevo ticket.
4. **Brechas restantes en `ELIANA-Comandero` (Android APK):**
   - `ComanderoOrderScreen.tsx` no consume `pos_categorias` dinámicas (`catalogVersion` / `WP-CAT-01..04`) de la misma forma que Desktop, carece del indicador silencioso unificado de 3 estados (`En línea` / `Sincronizando` / `Modo local` sin jerga técnica `LAN 192.168...` / `NUBE` en operación normal), conserva props/modales muertos de `Mover/Unir Mesa` (`ComanderoOrderScreen.tsx:147-148, 1813-1856` y `ComanderoMobileApp.tsx:1681-1718`) que chocan con `403 COMANDERO_FORBIDDEN` en `comandero-bridge`, y envía `AVANZAR_KDS_COCINA` en lugar de `ACTUALIZAR_ESTADO_COCINA`.

---

## 2. DISEÑO DEL NÚCLEO ÚNICO BASADO EN CAPACIDADES

### 2.1 `lib/posTerminalCapabilities.ts` (Puro, cero `next/*`, cero React)

Única fuente de verdad declarativa para `PosAppShell`, `usePosOrderMutations`, `usePosKeyboardNavigation`, `usePosShiftAndHardware`, `PosTerminalSettingsModal` y `ComanderoMobileApp`.

```ts
// lib/posTerminalCapabilities.ts
export type PosTerminalKind =
  | 'CAJA_PRINCIPAL'
  | 'CAJA_AUXILIAR'
  | 'COMANDERO_PC'
  | 'COMANDERO_ANDROID';

export interface ResolveTerminalCapabilitiesInput {
  terminalKind: PosTerminalKind;
  userRole?: string | null;
  hasFullAdminPermission?: boolean;
  isForeignReadOnlyTicket?: boolean;
  politicaAnulacionComandados?: 'CAJA_CON_AUDITORIA' | 'ESTRICTO_PIN';
}

export interface TerminalCapabilities {
  terminalKind: PosTerminalKind;
  isCashRegister: boolean;          // true en CAJA_PRINCIPAL y CAJA_AUXILIAR (100% idénticas en UI/negocio)
  isComandero: boolean;             // true en COMANDERO_PC y COMANDERO_ANDROID

  // ÚNICA diferencia permitida entre CAJA_PRINCIPAL y CAJA_AUXILIAR (infraestructura de red):
  hostsLocalLanStore4545: boolean;  // true SOLO en CAJA_PRINCIPAL
  drainsLanOutboxToCloud: boolean;  // true SOLO en CAJA_PRINCIPAL
  connectsToPrimaryLan4545: boolean;// true en CAJA_AUXILIAR, COMANDERO_PC y COMANDERO_ANDROID

  // Capacidades operativas de Caja (idénticas entre CAJA_PRINCIPAL y CAJA_AUXILIAR):
  canRequireCashShift: boolean;     // true en ambas Cajas, false en Comanderas
  canChargeAndInvoiceF12: boolean;  // true en ambas Cajas, false en Comanderas
  canOpenCashDrawerF10: boolean;    // true en ambas Cajas, false en Comanderas
  canPerformCashCutShiftF4: boolean;// true en ambas Cajas, false en Comanderas
  canManageCashMovements: boolean;  // Entradas/Salidas/Cartera/Devoluciones: true en ambas Cajas
  canManageCounterAndDelivery: boolean; // Mostrador y Domicilios completos: true en ambas Cajas
  canTransferOrMergeTables: boolean;// Mover/Unir/Separar mesas: true en ambas Cajas, false en Comanderas
  canCancelCommandedWithAudit: boolean; // Idéntico en CAJA_PRINCIPAL y CAJA_AUXILIAR según política
  canViewAllCashRegistersInCut: boolean;// Basado en rol admin/gestor, NUNCA bloqueado en CAJA_AUXILIAR
  canScanLanPrinters: boolean;      // true en ambas Cajas

  // Visibilidad de tickets y sesión:
  ticketVisibilityScope: 'ALL_OPEN_ORDERS' | 'OWNED_PLUS_EXPLICIT_PREVIEW';
  requiresWaiterPinPerSession: boolean; // true en Comanderas
  logoutShortcut: 'ALT+L' | 'F4';       // Único botón/atajo coherente sin duplicados

  // Permisos sobre el ticket actualmente seleccionado (bloqueo coherente en Solo Lectura):
  isReadOnlyTicketView: boolean;
  canMutateActiveTicket: boolean;       // false si isForeignReadOnlyTicket === true
  canAddCatalogOrGroupItems: boolean;   // false si isForeignReadOnlyTicket === true
  canEditOrDeleteTicketItems: boolean;  // false si isForeignReadOnlyTicket === true
  canCancelActiveTicket: boolean;       // false si isForeignReadOnlyTicket === true
  canSendKitchenComandaF6: boolean;     // false si isForeignReadOnlyTicket === true
  canRequestPrecuentaAltP: boolean;     // true (permitido en consulta de mesa ajena si hay ítems activos)
}
```

**Reglas invariantes de `resolveTerminalCapabilities`:**
1. **`CAJA_PRINCIPAL` y `CAJA_AUXILIAR` producen exactamente el mismo objeto de capacidades de UI, atajos, permisos operativos, anulación con auditoría, impresoras y corte**, difiriendo **exclusivamente** en `hostsLocalLanStore4545` (`true` vs `false`), `drainsLanOutboxToCloud` (`true` vs `false`) y `connectsToPrimaryLan4545` (`false` vs `true`).
2. **`COMANDERO_PC`** comparte el mismo shell, catálogo, `useMenuDelDiaFlow`, `posGroupComposerEngine` e indicador silencioso de 3 estados, apagando declarativamente `canChargeAndInvoiceF12`, `canOpenCashDrawerF10`, `canPerformCashCutShiftF4`, `canManageCashMovements` y `canTransferOrMergeTables`, con **un solo** botón/atajo de cierre de sesión de mesero (`F4` con alias silencioso `Alt+L`, jamás dos botones en header) y **un solo** botón `F6` en footer.
3. Cuando `isForeignReadOnlyTicket === true`, `canMutateActiveTicket`, `canAddCatalogOrGroupItems`, `canEditOrDeleteTicketItems`, `canCancelActiveTicket` y `canSendKitchenComandaF6` pasan todos a `false`, bloqueando simultáneamente JSX, handlers en `usePosOrderMutations` y atajos en `usePosKeyboardNavigation`.

---

### 2.2 `lib/posTicketVisibility.ts` (Puro, cero `next/*`, cero React — compartido por Desktop y Android)

```ts
// lib/posTicketVisibility.ts
export interface AuthenticatedWaiterIdentity {
  id?: string | null;
  username?: string | null;
  nombre: string;
}

export interface TicketOwnershipRecord {
  id: string;
  estado?: string | null;
  canal_venta?: string | null;
  mesa_numero?: number | null;
  mesero_id?: string | null;
  mesero_nombre?: string | null;
  creado_por_usuario?: string | null;
  cajero_nombre?: string | null;
}

export interface ResolveVisibleTicketsInput<T extends TicketOwnershipRecord> {
  openOrders: T[];
  visibilityScope: 'ALL_OPEN_ORDERS' | 'OWNED_PLUS_EXPLICIT_PREVIEW';
  activeWaiter: AuthenticatedWaiterIdentity | null;
  currentActiveOrderId: string | null;
  explicitForeignPreviewOrderId: string | null;
}

export interface ResolvedTicketVisibility<T extends TicketOwnershipRecord> {
  ownedOrders: T[];
  visibleStripOrders: T[];          // Barra superior en Desktop / "Mis órdenes" + preview en Android
  nextActiveOrderId: string | null; // NUNCA auto-selecciona un ticket ajeno
  nextExplicitForeignPreviewOrderId: string | null;
  isActiveOrderForeignReadOnly: boolean;
}
```

**Reglas puras exactas de `lib/posTicketVisibility.ts`:**
1. **`isTicketOwnedByWaiterStrict(order, activeWaiter)`:**
   - En Comanderas **NO existe bypass por `isAdmin`** ni asignación implícita cuando `!owner`: un ticket solo es propio si `activeWaiter` está autenticado y coincide normalizado (trim + case-insensitive + sin tildes opcional) por `mesero_id === activeWaiter.id`, o `mesero_nombre` contra `activeWaiter.nombre | activeWaiter.username`, o (solo si `mesero_nombre` está vacío) `creado_por_usuario` contra `activeWaiter.nombre | activeWaiter.username`. Tickets de `Mostrador` creados por Caja sin `mesero_nombre` **no** pertenecen a ningún mesero.
2. **En Cajas (`visibilityScope === 'ALL_OPEN_ORDERS'`):**
   - `visibleStripOrders = openOrders`; si `currentActiveOrderId` no existe, `nextActiveOrderId = openOrders[0]?.id ?? null`; `isActiveOrderForeignReadOnly = false`.
3. **En Comanderas (`visibilityScope === 'OWNED_PLUS_EXPLICIT_PREVIEW'`):**
   - Si `!activeWaiter`, `visibleStripOrders = []` y `nextActiveOrderId = null`.
   - `ownedOrders = openOrders.filter(o => isTicketOwnedByWaiterStrict(o, activeWaiter))`.
   - **Cero auto-selección de tickets ajenos:** si `currentActiveOrderId` es `null` (ej. `LUCERO` recién entra, o cerró su último ticket, o llega un polling con `Mesa 10` de `MARIA`), `nextActiveOrderId = ownedOrders[0]?.id ?? null`. Si `LUCERO` no tiene tickets propios, `nextActiveOrderId = null` (estado limpio listo para abrir mesa o `+ Nuevo Ticket`).
   - **Excepción controlada desde Mapa de Mesas (`F2` / tap en mapa Android):** solo cuando el mesero abre explícitamente una mesa ocupada de otro mesero desde el mapa se establece `explicitForeignPreviewOrderId = targetOrder.id` y `currentActiveOrderId = targetOrder.id`. Mientras `currentActiveOrderId === explicitForeignPreviewOrderId`, `visibleStripOrders = [previewOrder, ...ownedOrders]` con badge `"SOLO LECTURA · <MESERO>"` y botón `"Cerrar vista"`. En cuanto el mesero pulsa `"Cerrar vista"`, cambia a un ticket propio, crea un ticket nuevo o cierra sesión, `explicitForeignPreviewOrderId` vuelve automáticamente a `null` y la mesa ajena desaparece de su barra.

---

## 3. PLAN COMPACTO Y ATÓMICO PARA HELIUM MEDIUM (`WP-PAR-01` .. `WP-PAR-04`)

### `WP-PAR-01` — Paridad Total de Acciones y Estado en `LanStore :4545` + `/api/pos` + `comandero-bridge` y Bus LAN Coherente en `CAJA_AUXILIAR`
- **Objetivo:** Erradicar definitivamente `"Acción POS no reconocida"` (`HTTP 400`) en cualquier combinación de terminales y eliminar el split-brain de totales/ítems `EN_CONSTRUCCION` entre `CAJA_PRINCIPAL`, `CAJA_AUXILIAR` y `COMANDERO`.
- **Archivos exactos a modificar / crear:**
  1. `app/api/pos/route.ts` — Agregar soporte/alias retrocompatibles idempotentes para: `ELIMINAR_ITEM_PENDIENTE` -> mismo flujo de anulación de ítem pendiente (`2444`), `ACTUALIZAR_CANTIDAD` -> mismo flujo de actualización de cantidad (`4208`), `AVANZAR_KDS_COCINA` -> alias a `ACTUALIZAR_ESTADO_COCINA` (`4451`), `MARCAR_IMPRESION_REMOTA` -> alias a `CONFIRMAR_IMPRESION_REMOTA` (`5849`), `ANULAR_ORDEN` -> alias a `ANULAR_ORDEN_COMPLETA` (`3866`), y `PROBAR_IMPRESION_TERMINAL` -> no-op auditable `200 OK` para que jamás falle si llega en `SYNC_OUTBOX_BATCH`. Además, soportar consolidación opcional atómica `merge_and_remove_item_id` dentro de `ACTUALIZAR_ITEM_GRUPO_ORDEN` (`2321`).
  2. `src-tauri/src/main.rs` — En `POST /lan/action` (`apply_and_queue_action`, `7146-8798`):
     - Normalizar alias (`AVANZAR_KDS_COCINA` -> `ACTUALIZAR_ESTADO_COCINA`, `MARCAR_IMPRESION_REMOTA` -> `CONFIRMAR_IMPRESION_REMOTA`, `ELIMINAR_ITEM_PENDIENTE`, `ACTUALIZAR_CANTIDAD`).
     - En `ABRIR_O_AGREGAR_ORDEN` (`7501`), incluir `extra_resp.insert("items", items_array)` con los ítems reales persistidos en `result_orden` para que `optimisticItemIdMapRef` mapee `tempItemId -> realItemId` inmediatamente en LAN.
     - En `ACTUALIZAR_ITEM_GRUPO_ORDEN` (`7825`), pasar `Some(&persisted_id_map)` a `apply_update_group_item_on_root` y usar `item_group_instance_id` (`1294`) en `6226-6239` + soporte atómico de `merge_and_remove_item_id`.
     - Implementar handlers locales o no-queue para acciones efímeras (`PROBAR_IMPRESION_TERMINAL`, `ENCOLAR_IMPRESION_COMANDA`, `CONFIRMAR_IMPRESION_REMOTA`) y **validar contra whitelist explícita de acciones reconocidas** antes de insertar en `sync_outbox` (`8765`), evitando que acciones inválidas envenenen la cola hacia Cloud.
  3. `app/api/pos/comandero-bridge/route.ts` — Aceptar `ACTUALIZAR_ESTADO_COCINA` como alias de `AVANZAR_KDS_COCINA` (`1174`) y soportar `merge_and_remove_item_id` en `ACTUALIZAR_ITEM_GRUPO_ORDEN` (`739`).
  4. `components/pos/PosAppShell.tsx` y `hooks/pos/usePosOrderMutations.ts` —
     - **LAN-First coherente cuando `effectiveLanHost` está activo en la subred:** En `CAJA_AUXILIAR` y `COMANDERO_PC`, si `effectiveLanHost` responde saludable (`lanReachable`), leer snapshot y suscribirse a `lanWaitChange(effectiveLanHost)` (`PosAppShell.tsx:1006,1237`) incluso cuando `isOnline === true`, y enrutar mutaciones operativas POS primero a `lanPostAction(effectiveLanHost)` (dejando que `CAJA_PRINCIPAL` consolide el outbox a Cloud), con fallback transparente a `posFetch('/api/pos')` únicamente si `CAJA_PRINCIPAL :4545` no está alcanzable.
     - Usar `merge_and_remove_item_id` atómico al consolidar ítems de grupo (`usePosOrderMutations.ts:965-991`) en lugar de dos requests separados.
  5. `tests/posActionParityAndLanSync.test.ts` (nuevo) — Pruebas unitarias validando matriz de acciones, remapeo de IDs de grupo y no-envenenamiento de outbox.
- **Verificación del paquete:** `cargo check` en `src-tauri/`, `npx tsc --noEmit` y Vitest sobre `tests/posActionParityAndLanSync.test.ts`.

---

### `WP-PAR-02` — Núcleo Único `lib/posTerminalCapabilities.ts`, Paridad 100% `PRINCIPAL` = `AUXILIAR`, Limpieza de UI/Atajos en `COMANDERO` y Reset Determinístico de Menú del Día / Grupos
- **Objetivo:** Centralizar todas las reglas por tipo de terminal en `lib/posTerminalCapabilities.ts`, igualar al 100% `CAJA_PRINCIPAL` y `CAJA_AUXILIAR`, eliminar botones/atajos duplicados en `COMANDERO_PC`, bloquear herméticamente el modo Solo Lectura y erradicar pasos fantasma en `MENÚ DEL DÍA` / `GRUPOS`.
- **Archivos exactos a modificar / crear:**
  1. `lib/posTerminalCapabilities.ts` (nuevo) — Implementar `resolveTerminalCapabilities` y helpers puros sin imports `next/*` ni React.
  2. `lib/posSyncDiagnostics.ts` — Parametrizar `resolveCashierSyncIndicatorState` (`53-84`) con `terminalLabel?: string` opcional para eliminar el texto fijo `"Trabajando en Caja Principal..."` en `CAJA_AUXILIAR` y `COMANDERO`.
  3. `lib/posApiClient.ts` (`608-613`), `lib/posPeripheralManager.ts` (`644`) y `components/pos/PosTerminalSettingsModal.tsx` (`378-415`) — Igualar `CAJA_PRINCIPAL` y `CAJA_AUXILIAR` en política `CAJA_CON_AUDITORIA` y escaneo de impresoras `:9100`.
  4. `components/pos/PosAppShell.tsx`, `hooks/pos/usePosKeyboardNavigation.ts` y `hooks/pos/usePosOrderMutations.ts` —
     - Sustituir condicionales dispersos (`isComanderoMode`, `rolTerminal === 'PRINCIPAL'`, `canViewAllCajas` en `6745`) por `capabilities = resolveTerminalCapabilities(...)`.
     - **Header limpio sin duplicados:** Eliminar el segundo botón `Cerrar Sesión` duplicado (`4807-4818` vs `4701-4714`) dejando un único botón de cierre de sesión en Comandero (`F4 Cerrar Sesión`, manteniendo `Alt+L` solo como alias de teclado) y ocultar en Comandero el botón `Salir` que desvincula terminal; eliminar el botón OTA duplicado (`4791-4805` vs `4729-4752`).
     - **Footer y modo Solo Lectura hermético:** Eliminar la duplicidad de botones `F6` en footer de Comandero (`6113-6119` vs `6150-6158`) dejando un único CTA primario `F6 Enviar Comanda` (o `Solo Lectura` deshabilitado); bloquear con `!capabilities.canMutateActiveTicket` los botones `Borrar Art. (DEL)` (`5131`), `Eliminar (SHIFT+DEL)` (`5450, 6133`), `-`/`+`/`Nota`/`Trash2` de cada fila (`5604-5648, 5804-5848`), formulario `Agregar` (`5006`), panel derecho de catálogo/grupos (`5868`), atajo físico `F6` (`usePosKeyboardNavigation.ts:479`) y handlers `handleCambiarCantidadItem` / `handleAnularItem` / `ACTUALIZAR_NOTA_ITEM`.
  5. `hooks/pos/useMenuDelDiaFlow.ts` (`193-210`) y `components/pos/PosAppShell.tsx` (`2639-2644`) — Resetear de forma determinística `useMenuDelDiaFlow` y `composerState` (`activeGroupProductId`, `activeCategoryId`, `activeGroupInstanceId`, `queueInstanceIds`, `manualBacktrackActive`, y volver `catFiltro` a `'TODAS'` si el grupo activo desapareció) al cambiar de orden, al quedar 0 ítems pendientes del grupo tras borrar/sincronizar por `:4545`, al comandar/facturar/anular orden o al cerrar sesión de mesero.
  6. `tests/posTerminalCapabilitiesAndReset.test.ts` (nuevo) — Tests de paridad 100% `CAJA_PRINCIPAL` === `CAJA_AUXILIAR` (salvo flags de host `:4545`), restricciones de `COMANDERO`, bloqueo Solo Lectura y reset de grupos/Menú del Día.
- **Verificación del paquete:** `npx tsc --noEmit` y Vitest sobre `tests/posTerminalCapabilitiesAndReset.test.ts`.

---

### `WP-PAR-03` — Aislamiento Estricto de Tickets por Mesero (`lib/posTicketVisibility.ts`) en Comandera Escritorio y Android APK
- **Objetivo:** Garantizar que ninguna Comandera (PC ni Android) muestre ni auto-seleccione por defecto tickets de otro mesero (fin del caso `LUCERO` viendo `Mesa 10` de `MARIA`), permitiendo consulta Solo Lectura únicamente bajo selección explícita desde el mapa de Mesas (`F2`) con botón `"Cerrar vista"`.
- **Archivos exactos a modificar / crear:**
  1. `lib/posTicketVisibility.ts` (nuevo) — Implementar `isTicketOwnedByWaiterStrict`, `resolveVisibleOpenTickets` y `cycleVisibleTicketId` (cero `next/*`).
  2. `lib/posMultiTerminal.ts` (`60-76, 114-124`) — Delegar `filterOwnedOpenOrders` e `isOrderOwnedByWaiter` a las reglas estrictas o mantener firma compatible eliminando el bypass de `!owner` y el bypass automático de `isAdmin` en tiras por defecto de Comandera.
  3. `components/pos/PosAppShell.tsx` —
     - Agregar estado `explicitForeignPreviewOrderId: string | null` (seteado **únicamente** cuando en `COMANDERO_PC` el mesero hace clic/Enter sobre una mesa ocupada ajena desde `MESAS (F2)`).
     - Reemplazar `ordenActiva` (`2134-2146`) y `ordenesAbiertasStrip` (`2221-2232`) por `resolveVisibleOpenTickets(...)`: si el mesero autenticado no tiene tickets propios y no abrió explícitamente una vista previa desde `F2`, `ordenActiva` es `null` y la barra superior solo muestra `+ Nuevo Ticket` / acceso a `F2 Mesas`, con estado vacío claro en el área de ticket.
     - Agregar banner superior destacado en modo Solo Lectura con titular de la mesa y botón `"Cerrar vista"` (además de `Esc`) que limpia `explicitForeignPreviewOrderId` y regresa a los tickets propios del mesero.
     - Actualizar `handleCambiarTicketDireccion` (`2775-2792`) para ciclar solo sobre `visibleStripOrders` y limpiar `ordenActivaId` + `explicitForeignPreviewOrderId` en `handleCloseUserSessionOnly` (`3952-3956`) y al cambiar de mesero en `PosWaiterPinGate`.
  4. `components/comandero/ComanderoMobileApp.tsx` y `components/comandero/ComanderoTablesScreen.tsx` —
     - Integrar `resolveVisibleOpenTickets` / `isTicketOwnedByWaiterStrict` en `"Mis órdenes"` (`ComanderoTablesScreen.tsx:249-256`) y en la reconciliación de polling/snapshot (`ComanderoMobileApp.tsx:788-817`) para que jamás auto-abra una orden ajena ni mezcle órdenes sin mesero (`Mostrador`) o por flag `isAdmin`, limpiando cualquier preview ajeno al cerrar la orden o cerrar sesión del mesero.
  5. `tests/posTicketVisibility.test.ts` (nuevo) — Casos exhaustivos: `MARIA` abre `Mesa 10` -> `LUCERO` inicia sesión (ve `0` tickets abiertos, `ordenActiva === null`); `LUCERO` con rol admin inicia sesión en Comandera -> sigue viendo por defecto solo sus tickets; orden `Mostrador` de Caja sin `mesero_nombre` -> oculta en Comanderas; `LUCERO` abre `Mesa 10` desde `F2` -> entra en Solo Lectura temporal -> pulsa `"Cerrar vista"` o llega polling -> no secuestra foco ni queda fijada.
- **Verificación del paquete:** `npx tsc --noEmit` y Vitest sobre `tests/posTicketVisibility.test.ts`.

---

### `WP-PAR-04` — Alineación Final de Android APK (`ELIANA-Comandero`), Suite Integral de Regresión, `PROJECT_CONTEXT.md` y 6 Compuertas de Cierre
- **Objetivo:** Alinear `ELIANA-Comandero` (Android APK) con el núcleo estabilizado de Escritorio, ejecutar la suite completa de pruebas (Vitest + Rust) y cerrar las 6 compuertas obligatorias del proyecto.
- **Archivos exactos a modificar / crear:**
  1. `components/comandero/ComanderoMobileApp.tsx` —
     - Unificar acción KDS a `ACTUALIZAR_ESTADO_COCINA` (`1782`).
     - Consolidación atómica de grupos con `merge_and_remove_item_id` (`1026-1048`).
     - Propagar `pos_categorias` dinámicas (`catalogVersion` / `WP-CAT-01..04`) desde snapshot LAN/Cloud y sincronizar `resolveCashierSyncIndicatorState` (indicador silencioso de 3 estados `En línea` / `Sincronizando` / `Modo local`, dejando detalles IP/transporte solo en el panel de diagnóstico).
     - Eliminar handlers muertos `handleTransferMesa` / `handleUnirMesa` (`1681-1718`) bloqueados por política de Comandera.
  2. `components/comandero/ComanderoOrderScreen.tsx` —
     - Agregar botón `"Cerrar vista"` en el banner `MODO SOLO LECTURA` (`801-817`) y bloquear apertura de `Nota Ticket` (`744-755`), buscador (`890-927`), pestañas de catálogo (`929-959`) y `showMobilePrincipioPicker` (`1628`) cuando `isForeignOrder === true`.
     - Reset determinístico de `composerState` y `menuDiaStep` cuando la orden activa cambia, queda sin pendientes tras snapshot `:4545` o se envía comanda.
     - Retirar el modal muerto `tableActionMode` (`1813-1856`) y props asociadas.
  3. `tests/comanderoParityAndReadOnly.test.ts` (nuevo) — Pruebas de alineación de acciones Android, reset de compositor y bloqueo de solo lectura.
  4. `docs/PROJECT_CONTEXT.md` — Actualizar mapa vivo con `lib/posTerminalCapabilities.ts`, `lib/posTicketVisibility.ts` y cierre de `WP-PAR-01..04` manteniéndolo estrictamente `< 350` líneas.
- **Las 6 Compuertas Obligatorias de Cierre (Ejecución en `WP-PAR-04`):**
  1. **Compuerta 1 — TypeScript estricto Web + Desktop:** `npm run typecheck` (`tsc --noEmit`) con `0` errores.
  2. **Compuerta 2 — Invariante de frontera `next/*` y `route.ts`:** Verificación automática de **cero imports `next/*`** en `lib/*`, `hooks/pos/*`, `components/pos/*`, `components/comandero/*`, `components/admin-pos/*` y **cero exports no-HTTP** en `app/api/**/route.ts`.
  3. **Compuerta 3 — Compilación Rust `LanStore :4545`:** `cargo test` / `cargo check` en `src-tauri/` con `0` errores.
  4. **Compuerta 4 — Suite Vitest en `tests/`:** Ejecución en verde de `tests/posActionParityAndLanSync.test.ts`, `tests/posTerminalCapabilitiesAndReset.test.ts`, `tests/posTicketVisibility.test.ts`, `tests/comanderoParityAndReadOnly.test.ts` y suites previas `WP-RES` / `WP-AUTO` / `WP-PRT` / `WP-CAT` / `WP-BUG` (verificando ausencia de carpeta `__tests__/`).
  5. **Compuerta 5 — Build de Bundles POS Desktop / Móvil:** Build limpio de `pos-desktop` (Vite) / validación de bundle Capacitor sin dependencias rotas.
  6. **Compuerta 6 — Higiene Documental y SQL:** Confirmar `0` archivos nuevos en `supabase/migrations/` y `docs/PROJECT_CONTEXT.md` actualizado por debajo de `350` líneas.

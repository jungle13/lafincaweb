# AUDITORÍA TÉCNICA Y PLAN OFFLINE-FIRST LAN (`:4545`) — ELIANA POS / La Finca

> **Fecha de auditoría:** 2026-12-19
> **Arquitectura auditada:** Tauri 2.0 (`Rust` + `SQLite WAL` + HTTP `:4545`) · POS Desktop (`React 18` / Vite) · Comandero (`Capacitor Android APK` + Web LAN) · Cloud Sync (`Next.js 14 App Router` + `Supabase PostgreSQL`)
> **Referencia base:** `docs/PROJECT_CONTEXT.md` (Fase 2 `WP-01..WP-09`)

---

## 1. Diagnóstico Real con Evidencia de Código (6 Ejes)

### Eje 1 — Por qué se abren y se cierran/desaparecen solos los tickets sin internet

La desaparición de tickets en el equipo de pruebas (`192.168.80.18`, `cajaNombre: "CAJA PRINCPIAL PRUEBAS"`, `rolTerminal: "SECUNDARIA"`, `isPrimaryServer: false`, `ipCajaPrincipal: "192.168.1.51:4545"`) es consecuencia de una cadena exacta de 5 pasos verificados en código:

1. **Creación optimista en memoria React con escudo temporal `inFlightOrderIdsRef`:**
   - Al abrir mesa (`handleAbrirMesa`, `hooks/pos/usePosOrderMutations.ts:303-390`), crear venta mostrador (`handleNuevaVentaMostrador`, `:409-460`), crear domicilio (`handleCrearDomicilio`, `:2465-2508`) o agregar un ítem sin orden previa (`handleAgregarProducto`, `:527-549`; `handleInsertarItemsGrupo`, `:716-736`), la orden se inserta inmediatamente en `ordenes` en React y `enqueueOrderMutation` (`hooks/pos/usePosOrderMutations.ts:269-289`) registra su ID en `inFlightOrderIdsRef.current`.
2. **Doble bloqueo de red hacia la nube (`posFetch` + `desktop_http_proxy`):**
   - `executePosAction` (`components/pos/PosAppShell.tsx:898-1039`) evalúa `if (!navigator.onLine || !isOnline || lanConnected || isLanHostedWeb)` (`:985`). En Windows con router local encendido pero sin internet WAN, `navigator.onLine` sigue en `true`, por lo que al primer intento llama `posFetch('/api/pos', { timeoutMs: 7500 })` (`PosAppShell.tsx:990-996`).
   - En Tauri Desktop, `posFetch` (`lib/posApiClient.ts:243-283`) espera `7500ms` en `fetch()` (`:263-268`) y, al fallar, ejecuta en el `catch` un **segundo intento** por `invokeDesktopHttpProxy` (`desktop_http_proxy` en `src-tauri/src/main.rs:3566-3617`) de otros `7500ms` (`lib/posApiClient.ts:271-280`), reteniendo la mutación hasta **15 segundos**.
3. **Fallo de `runLanFallback()` por apuntar a `192.168.1.51:4545` y bug en auto-descubrimiento:**
   - Al caer a `runLanFallback` (`components/pos/PosAppShell.tsx:948-983`), usa `effectiveLanHost`. Como `posConfig.rolTerminal` quedó en `'SECUNDARIA'` (ver Eje 2), `effectiveLanHost` en `hooks/pos/usePosShiftAndHardware.ts:187-188` resuelve a `posConfig.ipCajaPrincipal` (`"192.168.1.51:4545"`) en lugar de `"127.0.0.1:4545"`.
   - `lanPostAction('192.168.1.51:4545', fullPayload)` (`lib/posHardwareBridge.ts:1202-1221`) deja un socket TCP en `SYN_SENT` durante `3000ms` hacia una subred inalcanzable y devuelve `null`.
   - En `PosAppShell.tsx:951` (igual que en `:790`), el auto-heal invoca `discoverPrimaryServerOnSubnet(effectiveLanHost, 4545)` pasándole **`"192.168.1.51:4545"` (4 octetos)**. Pero `discoverPrimaryServerOnSubnet` (`lib/comanderoLanClient.ts:207-218`) exige un prefijo de **3 octetos** (`const parts = cleanPrefix.split('.'); if (parts.length !== 3) return null;`), por lo que **retorna `null` instantáneamente sin escanear la red**.
   - Al ser `lanRes === null`, `runLanFallback` mete la acción en `offlineQueue` (`localStorage['eliana_pos_offline_queue_v1']`, `PosAppShell.tsx:973-982`) **sin escribir la orden ni en `LanStore` (`127.0.0.1:4545`) ni en `localStorage['eliana_pos_snapshot_v1']`**.
4. **Liberación del escudo `inFlightOrderIdsRef` + sobreescritura por `fetchPosState('live')`:**
   - Al concluir `runLanFallback`, el bloque `finally` de `enqueueOrderMutation` (`hooks/pos/usePosOrderMutations.ts:281-287`) ejecuta `inFlightOrderIdsRef.current.delete(orderKey)` y llama `scheduleDebouncedLiveSync()` (`PosAppShell.tsx:1446-1453`), disparando `fetchPosState('live')` a los **350ms** (además del `setInterval` cada `6000ms` en `PosAppShell.tsx:864-881` y `focus`/`visibilitychange` en `:884-896`).
   - En `fetchPosState('live')` (`PosAppShell.tsx:780-825`): falla `posFetch`, falla `lanGetState('192.168.1.51:4545')` (otro `SYN_SENT` de `2500ms`), y cae al bloque `localStorage.getItem('eliana_pos_snapshot_v1')` (`PosAppShell.tsx:810-814`), que contiene **la última foto vieja descargada cuando había internet** (sin el ticket nuevo).
   - `applyPosPayload(JSON.parse(rawSnap))` (`PosAppShell.tsx:629-641`) llama a `reconcileServerOrdersWithTombstonesAndInFlight` (`lib/posOptimisticEngine.ts:759-861`). Como `inFlightOrderIds.size === 0` (`:785`), reemplaza `ordenes` y `mesas` con el snapshot viejo y **el ticket recién abierto desaparece solo de la pantalla**.
5. **Rechazo `421` si apunta a `127.0.0.1:4545` siendo `SECUNDARIA` y deuda de `opt-ord-*`:**
   - Si una terminal en rol `SECUNDARIA` apunta a su propio `127.0.0.1:4545`, `handle_lan_connection` (`src-tauri/src/main.rs:3121, 3141-3150`) responde **`421 Misdirected Request` (`NOT_PRIMARY_SERVER`, `success: false`)**, haciendo que `runLanFallback` (`PosAppShell.tsx:960-962`) lance excepción y el `catch` de `usePosOrderMutations.ts:386-388 / 443-445 / 645-647` llame `fetchPosState('live')`, cerrando igualmente el ticket.
   - Adicionalmente, cuando se agrega un producto sin orden activa (`!targetOrdenId`), `handleAgregarProducto` (`hooks/pos/usePosOrderMutations.ts:528`) y `handleInsertarItemsGrupo` (`:717`) siguen creando IDs `opt-ord-${Date.now()}` en vez de `generatePosUuid()`, mientras `handleAbrirMesa` (`:318`) y `handleNuevaVentaMostrador` (`:412`) ya usan UUID v4 canónico.

---

### Eje 2 — Gestión de rol (`PRINCIPAL` vs `SECUNDARIA`) e IP LAN maestra (`192.168.1.51` vs `192.168.80.18`)

1. **Origen real de `rolTerminal`, `isPrimaryServer` e `ipCajaPrincipal`:**
   - **En Rust (`src-tauri/src/main.rs`):** `LanNodeConfig` (`main.rs:29-48`) vive **únicamente en RAM** (`Arc<Mutex<LanNodeConfig>>`, inicializado con `LanNodeConfig::default()` en `setup()`, `main.rs:4109`, con `rol_terminal = "PRINCIPAL"` y `caja_nombre = "Caja 1"`). `isPrimaryServer` se evalúa en cada conexión HTTP (`main.rs:3083`): `let is_primary = cfg.rol_terminal.eq_ignore_ascii_case("PRINCIPAL");`. Aunque existen comandos `save_terminal_binding_disk` / `load_terminal_binding_disk` (`main.rs:100-118`), **`setup()` jamás lee disco para configurar `LanNodeConfig`**.
   - **En WebView (`lib/posConfig.ts` + `hooks/pos/usePosShiftAndHardware.ts`):** Lee `localStorage['eliana_pos_terminal_config_v1']` (`lib/posConfig.ts:92, 187-256`) y la caja vinculada en `localStorage['eliana_bound_caja_v1']` (`hooks/pos/usePosShiftAndHardware.ts:83-96`).
2. **Causa exacta por la que quedó pegado en `SECUNDARIA` apuntando a `192.168.1.51:4545`:**
   - En la tabla `pos_cajas` de Supabase, la caja `"CAJA PRINCPIAL PRUEBAS"` fue creada con `es_principal = false` (porque la caja principal de producción en la red `192.168.1.x` ya ocupaba `es_principal = true` con `ip_local = "192.168.1.51"`).
   - En `hooks/pos/usePosShiftAndHardware.ts:64-69`, `deriveTerminalRoleFromCaja` fuerza:
     `return caja.es_principal ? 'PRINCIPAL' : 'SECUNDARIA';`.
   - Al montar (`usePosShiftAndHardware.ts:421-431`) y en cada `refreshTerminalCajas` (`GET /api/pos/cajas`, `:358-401`), el hook:
     1) Deriva `rolTerminal = 'SECUNDARIA'` desde `bound.es_principal === false` y lo empuja a Rust vía `syncLanNodeConfigToRust` (`configure_lan_node`, `main.rs:57-86`), apagando `isPrimaryServer` (`false`).
     2) Busca en `cajasCatalogo` la fila con `es_principal === true` (`const principalRow = cat.find((c) => c.es_principal && c.ip_local);`, `:373-385`) y **sobreescribe `posConfig.ipCajaPrincipal = "192.168.1.51:4545"`** en `localStorage`, aunque `192.168.1.51` pertenezca a otra subred distinta de `ipLocal` (`192.168.80.18`).
     3) Incluso si el usuario cambia manualmente el rol a `PRINCIPAL` en `PosTerminalSettingsModal` (`components/pos/PosAppShell.tsx:6155-6167`), `onSave` no invoca `syncLanNodeConfigToRust` y el siguiente `refreshTerminalCajas` / montaje vuelve a pisarlo con `'SECUNDARIA'`.
3. **Dependencias del texto literal `"PRINCIPAL"` en `cajaNombre` (impacto del typo `"PRINCPIAL"`):**
   - `src-tauri/src/main.rs:3083` **no** usa `caja_nombre` para `isPrimaryServer` (usa `cfg.rol_terminal`).
   - **Sí** existe dependencia literal de substring en `components/pos/PosCashCutView.tsx:318-319` (`String(a.caja_nombre || '').toUpperCase().includes('PRINCIPAL')` para ordenar cajas en el consolidado).
   - Además, los fallbacks `"CAJA PRINCIPAL"` en `src-tauri/src/main.rs:1651` y `components/pos/PosAppShell.tsx:564` provocan desalineación de llaves en los mapas por nombre `sesionesPorCaja`, `salidasPorCaja` y `jornadaCerradaPorCaja` (`main.rs:299-339`) si en un arranque en frío `boundCaja` aún no resolvió y el nombre real tiene typo (`"CAJA PRINCPIAL PRUEBAS"`).

---

### Eje 3 — Arranque en frío y persistencia en disco sin internet

1. **Qué persiste hoy en SQLite WAL (`src-tauri/src/local_db.rs` + `src-tauri/src/main.rs:154-262`):**
   - `main.rs:4100-4102` inicializa `app_data_dir()/eliana_pos_local.db` en modo `WAL` (`local_db.rs:48`). `LanStore::new` (`main.rs:155-180`) hidrata `ram_cache` desde `kv_snapshot WHERE key = 'lan_state'` y cada `write_atomic` (`main.rs:239-261`) persiste transaccionalmente en SQLite + indexa en `local_ordenes` y `local_sesiones_caja`.
   - `LanStore::write_state` (`main.rs:393-416`) preserva en disco entre refrescos `scope=live`: `pendingOps`, `idMap`, `productos` (incluyendo árbol 3 niveles `grupos_compuesto` → `opciones`, `es_grupo_menu_dia`, `modo_precio`, `codigo_rapido`), `operarios` (con `pin_hash`), `categorias`, `zonas`, `clientes`, `creditosClientes`, `cajasCatalogo`, `cargos`, `dispositivos`, `empresaConfig` y `catalogVersion`.
2. **Brechas críticas comprobadas ante cierre/reinicio del PC sin internet:**
   - **B3.1 — `LanNodeConfig` volátil en RAM (`main.rs:29-48, 4109`):** Al reiniciar Windows sin internet, `:4545` arranca como `caja_nombre: "Caja 1"` e impresora `127.0.0.1:9100` hasta que el WebView monte e invoque `configure_lan_node`.
   - **B3.2 — `LanStore` vacío si la caja nunca corrió como `PRINCIPAL` online (`PosAppShell.tsx:743-747`):** `lanSyncSnapshot` solo se ejecuta cuando `posConfig.rolTerminal === 'PRINCIPAL'`. En `"CAJA PRINCPIAL PRUEBAS"` (`SECUNDARIA`), SQLite quedó en `DEFAULT_EMPTY_LAN_STATE` (`productos: []`, `mesas: []`, `operarios: []`).
   - **B3.3 — `empresaConfig` ausente en `LanStore` (`app/api/pos/route.ts:806-845` y `PosAppShell.tsx:572-580`):** `/api/empresa` se guarda en `localStorage` del WebView pero nunca se incluye en `GET /api/pos` ni en `lanSyncSnapshot`, dejando a comanderas LAN sin `empresaConfig` (NIT, encabezado térmico, opciones de principio/sopa) en arranque en frío offline.
   - **B3.4 — Reinicio de contador `LAN_SEQ` a `1` (`src-tauri/src/main.rs:141`):** `static LAN_SEQ: AtomicU64 = AtomicU64::new(1);` vive solo en RAM. Tras reiniciar el aplicativo sin internet, los consecutivos locales `OFF-0001` (`main.rs:1995`) y `RC-OFF-0001` (`main.rs:2870`) se repiten.
   - **B3.5 — Relevo de cajero offline sin `eliana_offline_users_v1` (`lib/posApiClient.ts:106-133`):** `authenticateOffline` solo conoce usuarios que hayan iniciado sesión previamente en ese navegador, ignorando `operarios` ya persistidos en `LanStore` durante un relevo de turno (Corte X) sin internet.
   - **B3.6 — Crecimiento indefinido del blob `kv_snapshot`:** `LanStore` nunca purga órdenes `FACTURADA`/`ANULADA` de fechas anteriores ya sincronizadas.

---

### Eje 4 — Matriz de cobertura 100% offline en Caja Principal

1. **Login, cambio de mesero y PIN de supervisor offline:**
   - **Brecha crítica en `executePosAction` (`components/pos/PosAppShell.tsx:985-987` vs `:1017-1029`):** Cuando el POS ya está marcado offline (`!isOnline || lanConnected`), salta directo a `runLanFallback()` en la línea `986` **sin solicitar ni validar `verifySupervisorPinOffline`** (que solo estaba en el `catch` de red cuando `isOnline === true`). Operaciones sensibles (`ANULAR_ORDEN_COMPLETA` con comandados, devoluciones, apertura manual de cajón) se encolan sin `supervisor_pin` y al volver internet fallan con `403 SUPERVISOR_PIN_REQUIRED`.
   - **Brecha crítica en `handleConfirmCancelCommanded` (`hooks/pos/usePosOrderMutations.ts:1343-1373`):** Pide PIN en UI, pero en modo offline `runLanFallback` no lo verifica con `verifySupervisorPinOffline`, aceptando cualquier PIN inválido localmente y fallando con `403` al sincronizar.
   - **Brecha en `verifySupervisorPinOffline` (`lib/posApiClient.ts:161-168`):** Filtra solo `rol_sistema === 'ADMIN' || 'GESTOR'`, omitiendo `acceso_admin_total === true` y `SUPER_ADMIN_USERNAMES`.
   - **Brecha en `ASIGNAR_MESERO_ORDEN` (`src-tauri/src/main.rs:2336-2339`):** No actualiza `mesas[].mesero_actual` y falta en `apply_pending_overlay` (`main.rs:634-1083`).
2. **Tickets, ítems planos, Grupos de 3 niveles (`__GROUP_META__`), notas y borrado sin rebote:**
   - **Pérdida de `tarifa_impuesto` e `impoconsumo` en `LanStore` (`src-tauri/src/main.rs:1926-1938, 1981-1983, 2296-2317`):** A diferencia de `ACTUALIZAR_ITEM_GRUPO_ORDEN` (`main.rs:1278-1286`), `ABRIR_O_AGREGAR_ORDEN` y `ACTUALIZAR_ITEM_PRECIO_CANTIDAD` en Rust no copian `tarifa_impuesto`/`impuesto_valor` ni invocan `recalculate_order_totals_with_tax`. Además, `runLanFallback` (`PosAppShell.tsx:969-970`) fuerza un `lanGetState` inmediato que pisa el estado optimista con ítems sin `tarifa_impuesto`.
   - **Nota de principio Menú del Día perdida offline (`hooks/pos/usePosOrderMutations.ts:2744-2747`):** `handleAppendMenuDiaNote` envía `ACTUALIZAR_NOTA_ITEM` **sin `orden_id`**, y `LanStore` (`main.rs:1007-1013, 2278-2284`) exige `orden_id` para localizar el ítem, descartando la nota.
   - **Desalineación de campo `nota_general` en `ENVIAR_COMANDA`:** `usePosOrderMutations.ts:1663` y `ComanderoMobileApp.tsx:1472` envían `nota_general`, `app/api/pos/route.ts:1381` lee `nota_comanda_general`, y `LanStore` (`main.rs:2100-2163`) ignora ambos.
   - **Falta fallback `group_instance_id` al anular en `apply_and_queue_action` (`main.rs:2287`):** Solo compara `it.id == item_id`, mientras `apply_pending_overlay` (`:1017-1019`) sí soporta `group_instance_id`.
3. **Impresión térmica local y PDF sin internet:**
   - En Tauri Desktop (`lib/posHardwareBridge.ts:574-623, 886-893` + `src-tauri/src/winspool_native.rs:332-402`), tanto la impresión RAW `CP850` (Spooler USB/Windows y TCP `:9100`) como el archivado PDF local (`jsPDF` + `save_printable_pdf`) y el pulso RJ11 (`open_cash_drawer`, Pin 2 + Pin 5) funcionan **100% sin internet**.
4. **Domicilios (`ACTUALIZAR_DATOS_DOMICILIO`, `DESPACHAR_DOMICILIO_CONTRAENTREGA`):**
   - El despacho contraentrega e impresión de guía (`usePosOrderMutations.ts:1893-1991`, `main.rs:2212-2242`) funcionan offline sin abrir cajón.
   - **Brecha:** `PosAppShell.tsx:619-702` no hidrata `clientesDomicilioCache` con `data.clientes` del snapshot `full`, y al abrir `showDomicilioModal` (`:1741, 1768`) depende de `/api/admin-pos/clientes`, perdiendo autocompletado por teléfono sin internet. Además, `ACTUALIZAR_DATOS_DOMICILIO` en `main.rs:2192-2208` no recalcula `impoconsumo` (8% sobre domicilio).
5. **Facturación (`FACTURAR_ORDEN`) offline:**
   - `PosCheckoutModal.tsx` calcula localmente Impoconsumo 8% (incluyendo domicilio), Servicio Voluntario 0% sobre consumo sin domicilio (`:54-58`), redondeo `$50 COP` (`:260-267`) y apertura de cajón RJ11 (`:373, 711`).
   - **Brechas críticas en `LanStore` (`main.rs:2621-2700`):**
     1) **No genera consecutivo de factura offline:** Deja `"MESA 4"` o `"DOMICILIO"` como `consecutivo` en múltiples facturas distintas y no retorna `orden` actualizada a `executeConfirmarCobro` (`usePosOrderMutations.ts:2052-2075`).
     2) **No sella `sesion_caja_id`, `cajero_nombre`, `pagos_detalle`, `cliente_nombre`, `area_consumo`, `fecha` ni `pagado_at`:** Provoca mezcla de ventas entre Turno 1 y Turno 2 si hay Corte X offline, y oculta `CONSUMO_INTERNO` en F5 Ventas y en Corte de Caja (`consumosInternosHoy` vacío).
     3) Acciones `REGISTRAR_PAGO_PARCIAL`, `ELIMINAR_PAGO_PARCIAL`, `CAMBIAR_CANAL_ORDEN`, `UNIR_MESAS`, `UNIR_MESA_CONTIGUA` y `SEPARAR_MESA_CONTIGUA` existen en `apply_and_queue_action`, pero **faltan en `apply_pending_overlay`** (`main.rs:634-1083`).
6. **Turnos, Movimientos F7/F8 y Cortes X / Z offline:**
   - **Abrir turno (`PosAppShell.tsx:2985`, `main.rs:1845-1890`):** Usa `posConfig.ipCajaPrincipal` en vez de `effectiveLanHost`; genera `off-ses-*` (no UUID v4, rompiendo luego PostgreSQL al sincronizar), fija `numero_turno: 1`, no valida `jornadaCerradaPorCaja` y falta en `apply_pending_overlay`.
   - **Entradas F7 (`MOVIMIENTO_EFECTIVO_CAJA` tipo `ENTRADA`):** **Ignoradas en `LanStore` (`main.rs:2848-2885` solo procesa `tipo == "SALIDA"`)**, descuadrando `efectivoEsperado` en Corte X/Z. Las salidas F8 no se aíslan por `sesion_caja_id`, no actualizan `flujoEfectivoDetallado` y `PosCashFlowModal` requiere caché offline de `salidas_catalog`.
   - **Abonos, devoluciones y apertura manual de cajón:** Sin mutación local en `LanStore` (`abonosEfectivoHoy`, `devolucionesEfectivoHoy`, `eventosTurno`).
   - **Corte X / Z (`main.rs:2802-2847`):** No calcula ni retorna `resumen` (`CierreResumen`) ni persiste totales del turno cerrado en `sesiones`, dejando a `PosCashCutView` sin resumen post-cierre offline.

---

### Eje 5 — Comanderas (PC y APK) sincronizadas con Caja Principal sin internet

1. **Bloqueo por Circuit Breaker LAN cuando existe `deviceToken` (`lib/comanderoLanClient.ts:340-366, 521, 607`):**
   - Cuando una comandera APK ya fue vinculada con la nube (`hasCloudToken === true`), tras **3 fallos/timeouts cortos de Wi-Fi (`1500ms`)**, `markLanFailureForCircuitBreaker` aísla la LAN durante **25s a 60s** (`isLanCurrentlyIsolated() === true`). Durante ese lapso **omite `/lan/state`, `/lan/action` y `/lan/print`** e intenta ir a `https://lafincaweb.vercel.app/api/pos/comandero-bridge` (que falla tras `5s–6s` por falta de internet).
   - Además, en `lib/comanderoLanClient.ts:607`, **`triggerLanAutoHeal` está bloqueado con `!hasCloudToken`**: si el router local cambia la IP DHCP de Caja Principal mientras no hay internet, las comanderas con `deviceToken` **nunca auto-descubren la nueva IP LAN**.
2. **Errores de negocio `403` confundidos con caída de red LAN (`lib/comanderoLanClient.ts:669-683`):**
   - En `sendComanderoOpSmart`, cuando `LanStore` rechaza legítimamente una acción (`data.success === false`, ej. `FOREIGN_ORDER_READONLY` en mesa ajena o `COMANDERO_FORBIDDEN`), si `hasCloudToken === true` **no devuelve el error al mesero**: incrementa `consecutiveLanFailures` y reintenta por internet contra `comandero-bridge` (6s de espera + mensaje falso `"Sin conexión a internet ni a Caja Principal"` + activación indebida del circuit breaker LAN).
3. **`Mis Comandas` (`Sin cobrar` / `Cobrado`) colgado y sin cobradas offline (`components/comandero/ComanderoMyMovementsModal.tsx`):**
   - Línea `184`: `fetch('${base}/api/pos/mis-movimientos...')` **no tiene `AbortSignal.timeout`**, quedando colgado decenas de segundos sin internet antes de activar `buildLocalWaiterMovements` (`:218`).
   - Líneas `68-71` + `src-tauri/src/main.rs:2021-2041`: `LanStore` crea órdenes nuevas sin `fecha` ni `created_at`. Al facturarlas en Caja Principal offline (`estado = 'FACTURADA'`), `isOpen` pasa a `false`, `ordFecha` evalúa `"" !== fecha` y **todas las comandas cobradas offline desaparecen de `Mis Comandas → Cobradas`**.
4. **Prueba de impresión e idempotencia en `/lan/print`:**
   - `ComanderoMobileApp.tsx:1597` envía `PROBAR_IMPRESION_TERMINAL` a `/lan/action` (no implementada en `LanStore`, encola basura en `pendingOps` que luego falla `400` en `/api/pos`) en vez de imprimir vía `/lan/print`.
   - `POST /lan/print` (`main.rs:3270-3311`) no deduplica `job_key`.
   - `ComanderoMobileApp.tsx:347, 357` hace `fetch` a `/api/empresa` y `/api/pos/version` sin timeout.

---

### Eje 6 — Reconciliación segura al volver internet (Cero pérdida / Cero duplicados)

1. **Condición de carrera Pull-Before-Push (`components/pos/PosAppShell.tsx:728-748` vs `:1059-1214`):**
   - Al volver internet, si el `setInterval` de `fetchPosState('live')` (`:864-881`) o el evento `focus` (`:885-889`) responde antes de que `syncBidirectionalWithCloud` termine de drenar `pendingOps`/`offlineQueue`, la línea `740` ejecuta `applyPosPayload(data)` con el snapshot crudo de Supabase, **pisando en la UI de Caja Principal los tickets, cobros y turno creados offline**.
2. **Fallo fatal de UUID por `temp_sesion_id` (`off-ses-*`) no mapeado en `SYNC_OUTBOX_BATCH` (`app/api/pos/route.ts:4256-4314`):**
   - `SYNC_OUTBOX_BATCH` mapea `subData?.orden?.id` en `idMap` (`:4288-4295`), pero **jamás captura `subData?.sesion?.id` para `temp_sesion_id`**. Todas las facturas, pagos parciales, gastos y cierres X/Z del turno abierto offline viajan con `sesion_caja_id: "off-ses-..."`, causando error de sintaxis `UUID` en PostgreSQL.
3. **Descarte destructivo a `dead_letter` en 12 segundos (`PosAppShell.tsx:1126-1144`):**
   - Cualquier error `4xx` en `SYNC_OUTBOX_BATCH` (incluyendo fallos en cascada cuando la op #2 `FACTURAR_ORDEN` corre en el mismo lote donde la op #1 `ABRIR_O_AGREGAR_ORDEN` falló con `500`, o falta `supervisor_pin`) suma 3 intentos (3 × 4s = 12s), **hace ACK en `LanStore` y elimina la operación financiera hacia `localStorage['eliana_pos_dead_letter_v1']`**.
4. **Corrimiento de fecha contable al día siguiente (`app/api/pos/route.ts:878` + `PosAppShell.tsx:937-946`):**
   - `executePosAction` no estampa `fecha` en `fullPayload`. Al sincronizar al día siguiente, `const todayStr = body.fecha || getColombiaDateStr();` imputa ventas, gastos y cierres offline a la **fecha de reconexión** y no a la fecha real de operación.
5. **Huecos de idempotencia y trazabilidad de consecutivo:**
   - `MOVIMIENTO_EFECTIVO_CAJA` tipo `ENTRADA` (`app/api/pos/route.ts:2115-2129`) no deduplica por `idempotency_key`.
   - `FACTURAR_ORDEN` al sincronizar reemplaza el consecutivo por `POS-...` sin guardar referencia al consecutivo offline impreso en la tirilla del cliente.

---

## 2. Matriz de Estado Offline Actual vs Objetivo

| Funcionalidad | Caja Principal Offline hoy | Comandero LAN Offline hoy | Brecha exacta a cerrar |
| :--- | :---: | :---: | :--- |
| **Identidad de nodo `:4545` y subred LAN** | ❌ Roto si `es_principal=false` | ❌ Recibe `421` / timeout | `LanNodeConfig` solo en RAM; `deriveTerminalRoleFromCaja` fuerza `SECUNDARIA` + IP remota `192.168.1.51:4545`; `discoverPrimaryServerOnSubnet` recibe 4 octetos. |
| **Arranque en frío tras reiniciar PC sin red** | ⚠️ Parcial | ⚠️ Parcial | `LanNodeConfig` vuelve a `"Caja 1"`; `LAN_SEQ` vuelve a `1`; `empresaConfig` no está en `LanStore`; `LanStore` vacío si antes era `SECUNDARIA`. |
| **Login cajero / Relevo turno / PIN mesero** | ⚠️ Parcial | ✅ Operativo (`sha256Pure`) | Relevo X offline falla si el 2.º cajero no estaba en `eliana_offline_users_v1`; `PosWaiterPinGate` y `ComanderoPinScreen` sí funcionan offline. |
| **PIN Supervisor (anulaciones / devoluciones)** | ❌ Saltado offline -> `403` sync | ❌ Falla al sincronizar | `executePosAction` omite `verifySupervisorPinOffline` cuando `!isOnline`; `handleConfirmCancelCommanded` no valida PIN local. |
| **Abrir ticket (Mesa / Mostrador / Domicilio)** | ❌ Se cierra/desaparece solo | ⚠️ Depende de `:4545` primario | Timeouts `posFetch` (15s) + `SYN_SENT` + `fetchPosState` restaura `eliana_pos_snapshot_v1` viejo al liberarse `inFlightOrderIdsRef`; `opt-ord-*` residual. |
| **Ítems planos + Grupos 3 niveles (`__GROUP_META__`)** | ⚠️ Pierde `tarifa_impuesto` | ⚠️ Pierde `tarifa_impuesto` | `ABRIR_O_AGREGAR_ORDEN` y `ACTUALIZAR_ITEM_PRECIO_CANTIDAD` en `LanStore` no guardan `tarifa_impuesto` ni recalculan `impoconsumo`; rebote por `lanGetState` en `runLanFallback`. |
| **Notas de ítem, principio Menú Día y nota ticket** | ⚠️ Nota Menú Día y comanda fallan | ⚠️ Nota general en comanda falla | `handleAppendMenuDiaNote` omite `orden_id`; `ENVIAR_COMANDA` desalinea `nota_general` vs `nota_comanda_general`. |
| **Modo solo lectura `403` en mesas de otro mesero** | N/A (Caja edita todo) | ❌ Dispara circuit breaker LAN | `sendComanderoOpSmart` trata `data.success === false` como caída LAN cuando hay `deviceToken` y reintenta 6s contra la nube. |
| **Comandar e imprimir (USB Winspool / TCP `:9100`)** | ✅ 100% Local + PDF | ⚠️ Test print roto / sin dedup | Desktop imprime y archiva PDF local; Comandero falla en `PROBAR_IMPRESION_TERMINAL` y `/lan/print` no deduplica `job_key`. |
| **Domicilios y Despacho Contraentrega** | ⚠️ Sin búsqueda clientes offline | N/A | `clientesDomicilioCache` no se hidrata desde `LanStore`; `ACTUALIZAR_DATOS_DOMICILIO` en Rust no recalcula `impoconsumo` 8%. |
| **Facturar (`F12`), Impoconsumo 8%, Propina 0%, `$50`, RJ11** | ⚠️ Sin consecutivo ni `sesion_id` | Bloqueado por diseño (`403`) | `LanStore` no asigna consecutivo `OFF-...`, no sella `sesion_caja_id`/`pagos_detalle`/`fecha` y no alimenta `consumosInternosHoy`. |
| **Abrir Turno, F7/F8 Efectivo y Cortes X / Z** | ❌ Descuadra F7 y sin resumen X/Z | Bloqueado por diseño (`403`) | `off-ses-*` no es UUID; `ENTRADA` F7 ignorada en `LanStore`; salidas no filtran por `sesion_id`; Corte X/Z en Rust no retorna `CierreResumen`. |
| **`Mis Comandas` (`Sin cobrar` / `Cobrado`)** | ✅ Con fallback local | ❌ Colgado y sin `Cobradas` | Fetch sin timeout a `/api/pos/mis-movimientos` + órdenes offline en `LanStore` sin `fecha` desaparecen al pasar a `FACTURADA`. |
| **Reconciliación Cloud al volver internet** | ❌ Riesgo pérdida / fecha corrida | ✅ Transparente vía Caja Principal | Pull-before-push pisa UI; `off-ses-*` rompe UUID SQL; `dead_letter` borra en 3 intentos; falta `fecha` original e idempotencia en `ENTRADA` F7. |

---

## 3. Dudas Bloqueantes (Máximo 3, con Valor por Defecto Sensato)

> **Nota para ejecución:** Ninguna duda impide iniciar el plan si se aprueban los valores por defecto indicados.

1. **Formato del consecutivo impreso en facturas offline y vínculo con consecutivo oficial:**
   - **Duda:** ¿Se aprueba imprimir un consecutivo de contingencia local en la tirilla entregada al cliente mientras no hay internet y vincularlo al `POS-...` oficial al sincronizar?
   - **Valor por defecto sensato:** Sí. Imprimir `OFF-{CAJA_CORTA}-{AAMMDD}-{SEQ:04}` (secuencia monótona persistida en SQLite, nunca reiniciada a `1`) y al sincronizar en Supabase conservar el consecutivo oficial `POS-...` anexando `[REF-OFFLINE: OFF-...]` en `observaciones`/metadata para auditoría cruzada 1:1.
2. **Comportamiento de productos con `controla_inventario = true` sin internet:**
   - **Duda:** Si durante un corte de internet la existencia local estimada de una bebida/insumo llega a `0`, ¿debe bloquear el cobro o permitir vender con advertencia visual?
   - **Valor por defecto sensato:** Permitir la venta offline descontando existencia estimada en `LanStore` con aviso no bloqueante, conciliando el stock real en `rpc_facturar_orden` al reconectar (nunca frenar la fila de caja).
3. **Umbral de alerta y respaldo automático en operación offline prolongada:**
   - **Duda:** ¿A partir de cuánto tiempo sin sincronizar debe mostrarse aviso preventivo de respaldo local en Caja Principal?
   - **Valor por defecto sensato:** Operación continua permitida hasta los 14 días de sesión offline vigentes, mostrando banner preventivo si `pendingOps` supera 24 horas y disparando backup automático SQLite/CSV (`export_local_backup_now`) al ejecutar cada Corte X o Corte Z offline.

---

## 4. Plan de Trabajo Atómico para Helium Medium (`WP-OFF-01` a `WP-OFF-07`)

> **Invariantes obligatorios en TODOS los WPs:**
> - **Cero imports `next/*`** en `lib/*`, `hooks/pos/*`, `components/pos/*` y `components/comandero/*` (compatibilidad estricta con Vite Desktop `vite.desktop.config.ts` y Vite APK `vite.comandero.config.ts`).
> - **Intocable:** Lógica y contratos de Fase 2 (`WP-01..WP-09`), motor de Grupos de 3 niveles (`lib/posGroupComposerEngine.ts`, `__GROUP_META__`), fórmulas tributarias (`lib/impoconsumoCalculator.ts`, `lib/colombianTaxEngine.ts`) y matriz RBAC (`middleware.ts`, `lib/rbacPermissions.ts`).

---

### `WP-OFF-01` — Identidad Persistente del Nodo LAN (`PRINCIPAL` vs `SECUNDARIA`), Fin de `SYN_SENT` y Fast-Fail Offline

- **Dependencias previas:** Ninguna (Paquete base prioritario).
- **Archivos a modificar:**
  - `src-tauri/src/main.rs`
  - `lib/posConfig.ts`
  - `lib/posMultiTerminal.ts`
  - `lib/posApiClient.ts`
  - `hooks/pos/usePosShiftAndHardware.ts`
  - `components/pos/PosAppShell.tsx`
  - `components/pos/PosCashCutView.tsx`
- **Fuera de alcance (NO tocar):** `lib/posGroupComposerEngine.ts`, `components/pos/PosCheckoutModal.tsx`, `app/api/pos/route.ts`, migraciones SQL.
- **Especificación paso a paso exacta:**
  1. **Persistencia en disco de `LanNodeConfig` en Rust (`src-tauri/src/main.rs`):**
     - Agregar `Serialize, Deserialize` a `LanNodeConfig` (`main.rs:29-48`).
     - Al arranque en `setup()` (`main.rs:4095-4116`), leer `app_data_dir()/lan_node_config.json` (si existe) para hidratar `node_config` antes de `start_lan_server`.
     - En `configure_lan_node` (`main.rs:57-86`), escribir atómicamente (`lan_node_config.json.tmp` → `lan_node_config.json`) cada actualización recibida.
     - En `LanStore::read_state_for_caja_opts_since` (`main.rs:296-340`), resolver `sesionesPorCaja`, `salidasPorCaja` y `jornadaCerradaPorCaja` primero por `caja_id` (si se provee) y fallback case-insensitive por `caja_nombre`.
  2. **Blindaje de rol `PRINCIPAL` e IP local en `lib/posConfig.ts`, `lib/posMultiTerminal.ts` y `hooks/pos/usePosShiftAndHardware.ts`:**
     - En `lib/posConfig.ts`, agregar `forzarNodoPrincipalLocal?: boolean` en `ElianaPosConfig`.
     - En `lib/posMultiTerminal.ts`, agregar helper puro `isSameIpv4Subnet24(ipA: string, ipB: string): boolean`.
     - En `hooks/pos/usePosShiftAndHardware.ts` (`:64-69, 187-189, 373-401, 415-435`):
       - Si `posConfig.forzarNodoPrincipalLocal === true`, o si la terminal es Tauri Desktop tipo `CAJA_COBRO`/`CAJA_FACTURACION` y **no** existe una `principalRow` alcanzable en la **misma subred `/24`** que `ipLocal` (ej. `principalRow.ip_local = 192.168.1.51` vs `ipLocal = 192.168.80.18`), mantener `rolTerminal = 'PRINCIPAL'` e `ipCajaPrincipal = '127.0.0.1:4545'` (nunca importar una IP LAN de otra subred `/24` ni degradar el nodo local a `SECUNDARIA` huérfana).
       - Si `isLoopbackOrSelfLanHost(posConfig.ipCajaPrincipal, ipLocal)` es `true` en una caja de facturación Desktop, `effectiveLanHost` debe ser siempre `'127.0.0.1:4545'` y sincronizar `rolTerminal: 'PRINCIPAL'` a Rust.
  3. **Sincronización inmediata al guardar ajustes y arreglo de auto-heal en `PosAppShell.tsx`:**
     - En `onSave` de `PosTerminalSettingsModal` (`components/pos/PosAppShell.tsx:2871-2877, 6159-6166`), invocar `void syncLanNodeConfigToRust(next, deviceId)` inmediatamente y activar `forzarNodoPrincipalLocal: next.rolTerminal === 'PRINCIPAL'` cuando el usuario lo fije manualmente.
     - En `PosAppShell.tsx:790` y `:951`, extraer el prefijo de **3 octetos** desde `ipLocal` (o de `effectiveLanHost` normalizado sin puerto tomando `parts.slice(0, 3).join('.')`) antes de llamar `discoverPrimaryServerOnSubnet(subnetPrefix, 4545)`.
  4. **Eliminación de dependencia de texto `"PRINCIPAL"` en `PosCashCutView.tsx`:**
     - En `components/pos/PosCashCutView.tsx:318-319`, priorizar la caja actual (`s.caja_nombre.toLowerCase() === cajaNombre.toLowerCase()`) en lugar del literal `.includes('PRINCIPAL')` (que fallaba con `"PRINCPIAL"`).
  5. **Fast-fail en `posFetch` sin duplicar timeout (`lib/posApiClient.ts:243-283`):**
     - Si `typeof navigator !== 'undefined' && navigator.onLine === false`, lanzar error de red inmediato sin esperar `8000ms` ni llamar `invokeDesktopHttpProxy`.
     - Si `fetch()` abortó por `TimeoutError` / `AbortError`, **no** encadenar un segundo timeout completo en `invokeDesktopHttpProxy` (solo usar el proxy Rust cuando `fetch` falle en `<1500ms` por bloqueo CORS/TLS de WebView2 y con timeout máximo de `3000ms`).
- **Verificación obligatoria post-WP:**
  - `npm run test:unit` (nuevo `tests/lanNodeRoleAndSubnetGuard.test.ts` probando caja con `es_principal: false` en subred `192.168.80.18` vs nube `192.168.1.51`, typo `"CAJA PRINCPIAL PRUEBAS"`, prefijo de 3 octetos y fast-fail de `posFetch`).
  - `cargo test --manifest-path src-tauri/Cargo.toml` (test de persistencia y recarga en frío de `lan_node_config.json`).
  - Prueba manual sin internet: `GET http://127.0.0.1:4545/lan/health` devuelve `isPrimaryServer: true`, `rolTerminal: "PRINCIPAL"`, y `netstat -ano | findstr :4545` muestra **cero** conexiones `SYN_SENT`.

---

### `WP-OFF-02` — Blindaje Anti-Desaparición de Tickets Offline, UUID v4 Universal (`0ms`) y Push-Before-Pull

- **Dependencias previas:** `WP-OFF-01`.
- **Archivos a modificar:**
  - `hooks/pos/usePosOrderMutations.ts`
  - `components/pos/PosAppShell.tsx`
  - `lib/posOptimisticEngine.ts`
  - `src-tauri/src/main.rs`
- **Fuera de alcance (NO tocar):** `components/pos/PosCheckoutModal.tsx`, `components/pos/PosCashCutView.tsx`, `app/api/pos/route.ts`.
- **Especificación paso a paso exacta:**
  1. **Erradicar `opt-ord-*` remanentes (`hooks/pos/usePosOrderMutations.ts:527-549, 716-736`):**
     - En `handleAgregarProducto` y `handleInsertarItemsGrupo` cuando `!targetOrdenId`, usar `const newOrdUuid = generatePosUuid();` en lugar de `opt-ord-${Date.now()}-...` y enviar `orden_id: newOrdUuid` en `ABRIR_O_AGREGAR_ORDEN`. Así toda orden nace con su UUID v4 definitivo desde `0ms` en React, `LanStore` y PostgreSQL.
  2. **Sellar `fecha` y `created_at` de operación desde el origen (`PosAppShell.tsx` + `src-tauri/src/main.rs`):**
     - En `executePosAction` (`PosAppShell.tsx:937-946`), incluir siempre `fecha: (payload.fecha as string) || getColombiaDateStr()` y `client_created_at: new Date().toISOString()` en `fullPayload`.
     - En `LanStore::apply_and_queue_action` y `apply_pending_overlay` (`src-tauri/src/main.rs:819-833, 2021-2041`), persistir `fecha`, `created_at` y `caja_nombre` en toda orden nueva (`ABRIR_O_AGREGAR_ORDEN`).
  3. **Eliminar rebote en `runLanFallback` y actualizar snapshot local (`PosAppShell.tsx:948-983`):**
     - En `runLanFallback`, cuando `lanRes?.success` es `true`, **no** ejecutar `lanGetState` + `applyPosPayload(freshLan)` si `inFlightPosMutationsRef.current > 1` (evitando pisar clics rápidos consecutivos en memoria). Si `inFlightPosMutationsRef.current <= 1`, reconciliar siempre pasando por `reconcileServerOrdersWithTombstonesAndInFlight`.
     - Cuando `lanGetState` responda exitosamente en modo offline (`PosAppShell.tsx:802-806`) o tras mutar en `runLanFallback`, actualizar también `localStorage['eliana_pos_snapshot_v1']` para que el respaldo de `localStorage` jamás quede atrasado respecto a `LanStore`.
  4. **Regla estricta Push-Before-Pull en `fetchPosState` (`PosAppShell.tsx:720-780`):**
     - Antes de aplicar `applyPosPayload(data)` de un `GET /api/pos` exitoso desde la nube: si `posConfig.rolTerminal === 'PRINCIPAL'`, verificar `pendingOps` locales (`pendingLanCount > 0 || offlineQueue.length > 0` o `lanGetPendingOps(effectiveLanHost)` no vacío).
     - Si existen operaciones pendientes de subir, **no aplicar el `data` crudo de Supabase sobre React**; disparar `void syncBidirectionalWithCloud()` (o sincronizar `lanSyncSnapshot` con `LanStore` y leer `lanGetState` que ya tiene `apply_pending_overlay` aplicado) hasta que la cola quede en `0`.
- **Verificación obligatoria post-WP:**
  - `npm run test:unit` (nuevo `tests/offlineTicketPersistenceAndPushBeforePull.test.ts` simulando apertura de mesa, mostrador, domicilio, ráfaga de 5 productos sin internet, `fetchPosState('live')` a los 350ms y reconexión con outbox pendiente: 0 tickets cerrados o perdidos).
  - `cargo test --manifest-path src-tauri/Cargo.toml` (verificar `fecha` y `created_at` sellados en órdenes offline).
  - Prueba manual sin Wi-Fi/cable WAN: abrir 3 tickets (Mesa, Mostrador, Domicilio), agregar productos, esperar >30s y cambiar de foco de ventana; los 3 tickets permanecen intactos.

---

### `WP-OFF-03` — Persistencia Completa de Arranque en Frío, Secuencias Monótonas SQLite y Auth/PIN Offline

- **Dependencias previas:** `WP-OFF-01`, `WP-OFF-02`.
- **Archivos a modificar:**
  - `src-tauri/src/local_db.rs`
  - `src-tauri/src/main.rs`
  - `lib/posApiClient.ts`
  - `components/pos/PosAppShell.tsx`
  - `hooks/pos/usePosOrderMutations.ts`
- **Fuera de alcance (NO tocar):** `lib/posGroupComposerEngine.ts`, `components/pos/PosCheckoutModal.tsx`, `app/api/pos/route.ts`.
- **Especificación paso a paso exacta:**
  1. **Secuencia monótona persistida en SQLite (`src-tauri/src/local_db.rs` + `src-tauri/src/main.rs`):**
     - En `LocalPosDb` (`local_db.rs`), crear método atómico `next_persistent_seq(&self, counter_key: &str) -> u64` respaldado en una tabla `local_counters (key TEXT PRIMARY KEY, last_val INTEGER NOT NULL)` dentro de `eliana_pos_local.db`.
     - Reemplazar `next_off_seq()` en `LanStore` (`main.rs:141-145`) para que lea/incremente en `local_db` (con fallback a `AtomicU64` solo en tests sin DB), garantizando que `OFF-...` y `RC-OFF-...` jamás se reinicien a `0001` al cerrar y abrir el PC sin internet.
  2. **Catálogo completo + `empresaConfig` + `clientes` en `LanStore` (`PosAppShell.tsx`):**
     - En `PosAppShell.tsx:572-580`, al recibir `/api/empresa` (o desde `loadCachedEmpresaConfig()`), inyectar `empresaConfig` dentro del payload enviado a `lanSyncSnapshot(effectiveLanHost, ...)` en `fetchPosState` (`:747`).
     - Ejecutar `lanSyncSnapshot` en Tauri Desktop siempre que `effectiveLanHost === '127.0.0.1:4545'` (para que la SQLite local nunca quede en `DEFAULT_EMPTY_LAN_STATE`).
     - En `applyPosPayload` (`PosAppShell.tsx:688-695`), si `Array.isArray(data.clientes)`, hidratar `setClientesDomicilioCache(data.clientes as PosCliente[])` y, en `showDomicilioModal` (`:1741, 1768`), omitir `posFetch('/api/admin-pos/clientes')` cuando `!isOnline || lanConnected`, resolviendo teléfonos 100% contra `clientesDomicilioCache`.
  3. **Purga segura de histórico viejo en `kv_snapshot` (`src-tauri/src/main.rs`):**
     - En `LanStore::write_state`, conservar todas las órdenes del `fecha` actual, todas las órdenes en estado `ABIERTA` o `PRECUENTA` de cualquier fecha (ej. contraentregas pendientes) y cualquier orden referenciada en `pendingOps`, purgando del JSON en RAM únicamente órdenes `FACTURADA`/`ANULADA` de fechas pasadas ya sincronizadas (que siguen respaldadas en la tabla `local_ordenes` de SQLite).
  4. **Autenticación de cajeros y PIN de Supervisor 100% offline (`lib/posApiClient.ts`, `PosAppShell.tsx`, `usePosOrderMutations.ts`):**
     - En `verifySupervisorPinOffline` (`lib/posApiClient.ts:135-174`), aceptar también operarios con `acceso_admin_total === true` o `username` en `SUPER_ADMIN_USERNAMES` (`admin`, `eliana`, `arturo`, `jackeline`).
     - Extender `authenticateOffline(username, passwordOrPin, operariosFallback?)` (`lib/posApiClient.ts:106-133`) para que, si el cajero de relevo no está en `eliana_offline_users_v1`, valide contra `operariosFallback` (`acceso_pos_caja || acceso_admin_total`) comparando `sha256("pospin:" + op.id + ":" + passwordOrPin) === op.pin_hash`.
     - En `executePosAction` (`PosAppShell.tsx:985-987`), **antes** de invocar `runLanFallback()` para acciones que exigen supervisor (`ANULAR_ITEM_ORDEN` comandado, `ANULAR_ORDEN_COMPLETA` con comandados, `DEVOLVER_ITEM_FACTURADO`, `DEVOLVER_TICKET_COMPLETO`, `REGISTRAR_APERTURA_CAJON_SIN_VENTA`), si `fullPayload.supervisor_pin` no viene presente, solicitar `requestSupervisorPin` y validarlo con `verifySupervisorPinOffline(pin, operarios)`; si ya viene presente (ej. desde `handleConfirmCancelCommanded` en `usePosOrderMutations.ts:1366`), validarlo igualmente con `verifySupervisorPinOffline` antes de aceptar la mutación local.
- **Verificación obligatoria post-WP:**
  - `npm run test:unit` (nuevo `tests/offlineAuthSupervisorAndColdBoot.test.ts`).
  - `cargo test --manifest-path src-tauri/Cargo.toml` (test de `next_persistent_seq` cerrando y reabriendo `LocalPosDb` sin colisión de secuencia + purga selectiva de `kv_snapshot`).
  - Prueba manual: desconectar internet, cerrar completamente el `.exe`, volver a abrirlo en frío, validar catálogo/mesas/grupos/clientes domicilio, cambiar cajero y probar anulación de ítem comandado con PIN incorrecto (rechaza) y PIN correcto (aprueba).

---

### `WP-OFF-04` — Paridad Operativa en `LanStore`: Impuestos 8%, Notas, Grupos 3 Niveles y Facturación Offline

- **Dependencias previas:** `WP-OFF-02`, `WP-OFF-03`.
- **Archivos a modificar:**
  - `src-tauri/src/main.rs`
  - `hooks/pos/usePosOrderMutations.ts`
  - `components/pos/PosAppShell.tsx`
- **Fuera de alcance (NO tocar):** `lib/impoconsumoCalculator.ts`, `lib/posGroupComposerEngine.ts`, `app/api/pos/route.ts`.
- **Especificación paso a paso exacta:**
  1. **Impuestos 8%/0% exactos y totales consistentes en `LanStore` (`src-tauri/src/main.rs`):**
     - En `ABRIR_O_AGREGAR_ORDEN` (`apply_pending_overlay` `:709-723, 778-789` y `apply_and_queue_action` `:1905-1986, 2021-2044`) y en `ACTUALIZAR_ITEM_PRECIO_CANTIDAD` / `ACTUALIZAR_CANTIDAD` (`:2295-2318`), preservar `tarifa_impuesto` (resolviendo desde `incoming.tarifa_impuesto` → `productos_venta.tarifa_impoconsumo` → `8.0`), calcular `impuesto_valor = Self::compute_included_tax(sub, tarifa)` e invocar `Self::recalculate_order_totals_with_tax(ord)` incluyendo el 8% sobre `costo_domicilio` (idéntico a `calcularDiscriminacionImpoconsumo`).
     - Aplicar el mismo `recalculate_order_totals_with_tax` en `ACTUALIZAR_DATOS_DOMICILIO` (`main.rs:908-925, 2192-2209`).
  2. **Paridad de Notas, Menú del Día y Grupos 3 niveles (`main.rs` + `usePosOrderMutations.ts`):**
     - En `handleAppendMenuDiaNote` (`hooks/pos/usePosOrderMutations.ts:2743-2747`), enviar siempre `orden_id: targetOrdenId ? (optimisticOrderIdMapRef.current[targetOrdenId] || targetOrdenId) : undefined`.
     - En `LanStore` (`main.rs:1007-1027, 2278-2295`), si `orden_id` llega vacío en `ACTUALIZAR_NOTA_ITEM`, buscar el `item_id` a través de las órdenes abiertas; y en `ANULAR_ITEM_ORDEN` / `ELIMINAR_ITEM_PENDIENTE` dentro de `apply_and_queue_action` (`:2287`), agregar el mismo match por `group_instance_id` (`__GROUP_META__`) que ya existe en `apply_pending_overlay`.
     - En `ENVIAR_COMANDA` (`main.rs:975-1000, 2100-2163` y `usePosOrderMutations.ts:1663`), aceptar tanto `nota_general` como `nota_comanda_general`, actualizando `observaciones` de la orden y pasando `estado_domicilio` de `RECIBIDO` a `EN_COCINA` cuando `canal_venta == "DOMICILIO"`.
  3. **Cobertura completa de `apply_pending_overlay` (`src-tauri/src/main.rs:634-1083`):**
     - Agregar en `apply_pending_overlay` las acciones que hoy solo estaban en `apply_and_queue_action`: `ASIGNAR_MESERO_ORDEN` (actualizando también `mesas[].mesero_actual` en ambos métodos), `ASIGNAR_CLIENTE_ORDEN`, `ASIGNAR_DOMICILIARIO_ORDEN`, `ACTUALIZAR_ESTADO_DOMICILIO`, `REGISTRAR_PAGO_PARCIAL`, `ELIMINAR_PAGO_PARCIAL`, `CAMBIAR_CANAL_ORDEN`, `UNIR_MESAS`, `UNIR_MESA_CONTIGUA` y `SEPARAR_MESA_CONTIGUA`.
  4. **Facturación offline completa con consecutivo de contingencia (`src-tauri/src/main.rs:2621-2700` + `usePosOrderMutations.ts:2052-2138`):**
     - En `FACTURAR_ORDEN` dentro de `LanStore`:
       - Si el `consecutivo` actual de la orden no empieza por `POS-` ni `OFF-` (ej. `"MESA 4"`, `"DOMICILIO"`, `"T-..."`), asignar consecutivo único persistido `OFF-{CAJA_TAG}-{YYMMDD}-{SEQ:04}` usando `next_persistent_seq` y guardar `consecutivo_offline` en la orden y en el `op_json` encolado en `pendingOps`.
       - Sellar en la orden facturada: `sesion_caja_id`, `caja_id`, `caja_nombre`, `cajero_nombre`, `fecha`, `pagado_at`, `closed_at`, `cliente_nombre`, `cliente_telefono`, `area_consumo`, `pagos_detalle` y desglose de medios de pago + `propina` + `descuento` + `impoconsumo`.
       - Si `metodo_pago == "CONSUMO_INTERNO"`, insertar/actualizar en `consumosInternosHoy` del estado `LanStore`.
       - Retornar `extra_resp.insert("orden", ...)` desde `LanStore` y, en `executeConfirmarCobro` (`hooks/pos/usePosOrderMutations.ts:2052-2075`), tomar `const finalConsecutivo = (res?.orden as PosOrden | undefined)?.consecutivo || ordenActiva.consecutivo;` antes de construir `ticketData`, guardar `lastPayment` e imprimir la tirilla y el PDF.
- **Verificación obligatoria post-WP:**
  - `npm run test:unit` (test de `executeConfirmarCobro` tomando consecutivo `OFF-...` retornado por `LanStore`, notas de Menú del Día con `orden_id` y domicilio con Impoconsumo 8%).
  - `cargo test --manifest-path src-tauri/Cargo.toml` (tests de `FACTURAR_ORDEN` offline con consecutivo `OFF-...`, `tarifa_impuesto` 8% vs 0%, `CONSUMO_INTERNO`, pagos mixtos/parciales y `apply_pending_overlay` de traslados/uniones de mesa).
  - Prueba manual sin internet: abrir mesa, armar Menú del Día + Grupo 3 niveles + bebida excluida 0%, editar notas, facturar en efectivo/mixto, verificar cajón RJ11, tirilla impresa con `OFF-...` e Impoconsumo/Servicio Voluntario exactos, y visibilidad en `F5 Ventas`.

---

### `WP-OFF-05` — Turnos UUID v4, Flujo de Efectivo F7/F8, Devoluciones y Cortes X / Z 100% Offline

- **Dependencias previas:** `WP-OFF-03`, `WP-OFF-04`.
- **Archivos a modificar:**
  - `src-tauri/src/main.rs`
  - `components/pos/PosAppShell.tsx`
  - `components/pos/PosCashFlowModal.tsx`
- **Fuera de alcance (NO tocar):** `lib/colombianTaxEngine.ts`, `rpc_calcular_cierre_caja` en SQL.
- **Especificación paso a paso exacta:**
  1. **Apertura de turno con UUID v4 canónico (`PosAppShell.tsx:2962-3022` + `src-tauri/src/main.rs:1845-1890`):**
     - En `onOpenShift` (`PosAppShell.tsx:2966-2991`), generar `sesion_id = generatePosUuid()` desde el cliente; en el fallback offline usar `effectiveLanHost` (nunca `posConfig.ipCajaPrincipal` crudo) y pasar `operarios` a `authenticateOffline(..., operarios)`.
     - En `LanStore` (`ABRIR_TURNO_CAJA`), usar el `sesion_id` UUID v4 recibido (solo generar UUID v4 en Rust si no vino), calcular `numero_turno = max_turno_hoy_caja + 1`, sellar `fecha` y `hora_apertura`, rechazar apertura si `jornadaCerradaPorCaja[caja] == true` (`CERRADA_TOTAL`), y agregar `ABRIR_TURNO_CAJA` a `apply_pending_overlay`.
  2. **Entradas F7, Salidas F8, Abonos, Devoluciones y Apertura Manual de Cajón en `LanStore` (`src-tauri/src/main.rs` + `PosCashFlowModal.tsx`):**
     - En `MOVIMIENTO_EFECTIVO_CAJA` (`main.rs:2848-2885` y `apply_pending_overlay`):
       - Soportar **`tipo == "ENTRADA"` (F7)** incrementando `entradasEfectivoHoy` (indexado por `sesion_caja_id` / `caja_nombre`), registrando evento `ENTRADA_EFECTIVO_CAJA` en `eventosTurno` y fila positiva en `flujoEfectivoDetallado`.
       - En **`tipo == "SALIDA"` (F8)**, aislar el acumulado por `sesion_caja_id` (para que un Corte X deje en `$0` las salidas del Turno 2), generar consecutivo `RC-OFF-{YYMMDD}-{SEQ:04}` con `next_persistent_seq`, fecha/hora local real y agregar fila negativa en `flujoEfectivoDetallado`.
     - En `components/pos/PosCashFlowModal.tsx`, cachear en `localStorage['eliana_pos_salidas_catalog_v1']` la respuesta de `GET /api/pos?scope=salidas_catalog` cuando haya red y usarla automáticamente sin error ni espera cuando `!navigator.onLine` o falle el fetch.
     - Implementar en `LanStore` (`apply_and_queue_action` + `apply_pending_overlay`) el reflejo local de `REGISTRAR_APERTURA_CAJON_SIN_VENTA` (`AC-OFF-...` en `eventosTurno`), `REGISTRAR_ABONO_CREDITO` (suma `abonosEfectivoHoy` si `metodo_pago == "EFECTIVO"`), `DEVOLVER_ITEM_FACTURADO` y `DEVOLVER_TICKET_COMPLETO` (suma `devolucionesEfectivoHoy` si efectivo + inserta en `devolucionesDia`).
  3. **Arqueo y resumen completo en Cortes X y Z offline (`src-tauri/src/main.rs:2802-2847`):**
     - Al procesar `CIERRE_PARCIAL_TURNO` o `CIERRE_TOTAL_CAJA` en `LanStore`, calcular sobre las órdenes `FACTURADA` y movimientos del `sesion_id` activo la fórmula canónica:
       `efectivo_esperado = round_cop_50(max(0, efectivo_inicial + ventas_efectivo + abonos_efectivo + entradas_efectivo - salidas_caja - devoluciones_efectivo))`
       y `diferencia = efectivo_contado - efectivo_esperado`.
     - Guardar en el registro cerrado de `sesiones` / `sesionesHoy`: `ventas_efectivo`, `ventas_datafono`, `ventas_transferencia`, `ventas_credito`, `total_propinas`, `total_vendido`, `total_salidas_calc`, `efectivo_esperado`, `efectivo_cierre`, `diferencia_cuadre`, `hora_cierre` y limpiar los acumuladores del turno saliente.
     - Retornar `resumen: { tipoCierre, efectivoEsperado, efectivoContado, diferenciaEfectivo, totalVendido }` en `extra_resp` para que `PosCashCutView` muestre el resultado inmediato, permita imprimir la tira de Corte X/Z y dispare respaldo local `exportLocalBackupNow()` en segundo plano.
- **Verificación obligatoria post-WP:**
  - `npm run test:unit` (test de `PosCashFlowModal` con caché offline y ciclo Turno 1 → Venta Efectivo → F7 Entrada → F8 Salida → Devolución → Corte X → Turno 2 con acumuladores limpios).
  - `cargo test --manifest-path src-tauri/Cargo.toml` (test unitario en Rust validando exactitud matemática `round_cop_50` de `CIERRE_PARCIAL_TURNO` y `CIERRE_TOTAL_CAJA` y aislamiento entre 2 turnos offline).
  - Prueba manual sin internet: abrir turno, cobrar 2 tickets, registrar F7 (`+$20.000`) y F8 (`-$15.000`), ejecutar Corte X con tirilla térmica, abrir Turno 2 con otro cajero y ejecutar Corte Z.

---

### `WP-OFF-06` — Comanderas (APK Android y PC) 100% Sincronizadas en LAN Pura Sin Internet

- **Dependencias previas:** `WP-OFF-01`, `WP-OFF-02`, `WP-OFF-04`.
- **Archivos a modificar:**
  - `lib/comanderoLanClient.ts`
  - `components/comandero/ComanderoMobileApp.tsx`
  - `components/comandero/ComanderoMyMovementsModal.tsx`
  - `src-tauri/src/main.rs`
- **Fuera de alcance (NO tocar):** `app/api/pos/comandero-bridge/route.ts` (no romper modo 4G cuando sí hay internet).
- **Especificación paso a paso exacta:**
  1. **Separar rechazos de negocio (`403`/`409`/`422`) de fallos de red en `sendComanderoOpSmart` (`lib/comanderoLanClient.ts:655-685`):**
     - Si `POST /lan/action` responde JSON válido con `data?.success === false` (ej. `FOREIGN_ORDER_READONLY`, `COMANDERO_FORBIDDEN`, `MISSING_DELIVERY_DATA`, `ALREADY_INVOICED`) o HTTP `400/401/403/404/409/422` (excepto `421 NOT_PRIMARY_SERVER`), llamar `resetLanIsolationState()` y **retornar inmediatamente `{ success: false, code: data?.code, error: data?.error }`** sin tocar `markLanFailureForCircuitBreaker` ni reenviar a la nube.
  2. **Arreglar Circuit Breaker LAN y Auto-Heal DHCP con `deviceToken` (`lib/comanderoLanClient.ts:336-401, 519-619`):**
     - No activar `lanIsolatedUntilMs` simplemente porque `hasCloudToken === true`; activar el aislamiento temporal de LAN **únicamente si el fallback a `/api/pos/comandero-bridge` tuvo éxito (`res.ok && data?.success`)** (confirmando que hay internet 4G/Wi-Fi con AP-Isolation). Si la nube también falla (restaurante sin internet), mantener `lanIsolatedUntilMs = 0` para que el siguiente ciclo reintente LAN de inmediato.
     - En `fetchComanderoStateSmart` (`:607`), ejecutar `triggerLanAutoHeal(cfg, onIpAutoHealed)` cuando hayan fallado **tanto LAN como Cloud** (`consecutiveLanFailures >= 2`), **sin importar si `hasCloudToken` es `true` o `false`**.
  3. **`Mis Comandas` instantáneo en LAN sin internet (`components/comandero/ComanderoMyMovementsModal.tsx` + `ComanderoMobileApp.tsx`):**
     - Pasar prop opcional `preferLocalOnly?: boolean` (`transportMode === 'LAN_CONNECTED'` cuando el último check cloud falló, o `!navigator.onLine`) a `ComanderoMyMovementsModal`.
     - Agregar `AbortSignal.timeout(2500)` al `fetch` de `/api/pos/mis-movimientos` (`ComanderoMyMovementsModal.tsx:184`) y, si `preferLocalOnly` es `true`, resolver en `0ms` directamente con `buildLocalWaiterMovements(localOrdenesFallback, waiterName, fecha)` mostrando tanto `Sin cobrar` como `Cobradas` (que ya traen `fecha` y `created_at` desde `WP-OFF-02`/`WP-OFF-04`).
  4. **Impresión de prueba real por `/lan/print`, deduplicación `job_key` y timeouts background (`ComanderoMobileApp.tsx` + `src-tauri/src/main.rs`):**
     - En `handleTestPrintTerminal` (`ComanderoMobileApp.tsx:1593-1609`), construir tirilla con `formatPeripheralTestSlip` / `formatThermalTicket` y enviarla vía `printComandaSmart` (`POST /lan/print`) a la impresora de comandas resuelta para la terminal, eliminando la acción inexistente `PROBAR_IMPRESION_TERMINAL`.
     - En `POST /lan/print` (`src-tauri/src/main.rs:3270-3311`), mantener un cache LRU/TTL en memoria de `job_key` (ventana de 30s) para responder `{ "success": true, "deduplicated": true }` ante reintentos de red Wi-Fi sin imprimir doble comanda.
     - Agregar `AbortSignal.timeout(3000)` a los fetches de `/api/empresa` y `/api/pos/version` en `ComanderoMobileApp.tsx:347, 357`.
- **Verificación obligatoria post-WP:**
  - `npm run test:unit` (nuevo `tests/comanderoLanPureOffline.test.ts` validando: error `FOREIGN_ORDER_READONLY` inmediato con `deviceToken` activo, auto-heal DHCP cuando caen LAN vieja + Cloud, y `buildLocalWaiterMovements` mostrando comandas creadas y cobradas offline).
  - `cargo test --manifest-path src-tauri/Cargo.toml` (test de deduplicación de `job_key` en `/lan/print`).
  - Prueba manual con router Wi-Fi local **sin cable WAN**: abrir APK Android y Comandero PC contra `<IP_CAJA_PRINCIPAL>:4545`, validar PIN, abrir mesa, intentar editar mesa de otro mesero (bloqueo solo lectura inmediato), comandar e imprimir en cocina, cobrar esa mesa en Caja Principal y verificar que pasa de `Sin cobrar` a `Cobrado` en `Mis Comandas` en `<2s`.

---

### `WP-OFF-07` — Reconciliación Outbox ACID Idempotente (`SYNC_OUTBOX_BATCH`) y Cuarentena Cero-Pérdida

- **Dependencias previas:** `WP-OFF-02`, `WP-OFF-04`, `WP-OFF-05`.
- **Archivos a modificar:**
  - `app/api/pos/route.ts`
  - `src-tauri/src/local_db.rs`
  - `src-tauri/src/main.rs`
  - `lib/posHardwareBridge.ts`
  - `components/pos/PosAppShell.tsx`
- **Fuera de alcance (NO tocar):** `lib/impoconsumoCalculator.ts`, `lib/colombianTaxEngine.ts`, `middleware.ts`.
- **Especificación paso a paso exacta:**
  1. **Mapeo completo de sesiones e idempotencia en `app/api/pos/route.ts`:**
     - En `ABRIR_TURNO_CAJA` (`route.ts:1103-1332`):
       - Si `body.sesion_id` es un UUID v4 válido y ya existe en `libro_caja_sesiones`, retornar `{ success: true, deduplicated: true, sesion: existing }` (idempotencia pura); si no existe, insertar usando `id: body.sesion_id` y `hora_apertura: body.hora_apertura || new Date().toISOString()`.
       - Permitir apertura en modo drenaje outbox cuando venga respaldada por `device_id` vinculado a la caja + `usuario_username`/`cajero_nombre` válidos en `libro_caja_usuarios`, sin exigir contraseña en texto plano.
     - En `SYNC_OUTBOX_BATCH` (`route.ts:4256-4314`):
       - Cuando `subData?.sesion?.id` esté presente, registrar en `idMap` tanto `rawOp.temp_sesion_id -> subData.sesion.id` como `rawOp.sesion_id -> subData.sesion.id`.
       - Antes de despachar cada `subReq`, remapear en `resolvedOp` los campos `orden_id`, `temp_orden_id`, `orden_origen_id`, `orden_destino_id`, `sesion_caja_id` y `sesion_id` usando `idMap`.
       - **Freno de dependencia por entidad en lote:** Si una operación falla para un `orden_id` o `sesion_id`, marcar esa entidad como bloqueada dentro del lote actual y **omitir sin ejecutar** (para reintentar en el próximo ciclo, sin contar fallo `4xx`) las operaciones posteriores del lote que apunten a la misma orden o sesión.
     - En `MOVIMIENTO_EFECTIVO_CAJA` tipo `ENTRADA` (`route.ts:2115-2129`), deduplicar por `body.idempotency_key` consultando `pos_auditoria_eventos` (`tipo_alerta = 'ENTRADA_EFECTIVO_CAJA'` y `metadata->>'idempotency_key' = idempKey`) y guardar `metadata: { idempotency_key: idempKey }` al insertar.
     - En `FACTURAR_ORDEN` (`route.ts:1846-1943`), si `body.consecutivo_offline` viene informado, anexar `[REF-OFFLINE: ${body.consecutivo_offline}]` en `observaciones` de `pos_ordenes` (si no estaba ya presente) para trazabilidad contable 1:1 con la tirilla física.
  2. **Reemplazar borrado `dead_letter` de 3 intentos por Cuarentena Persistente en SQLite (`local_db.rs`, `main.rs`, `posHardwareBridge.ts`, `PosAppShell.tsx`):**
     - En `LocalPosDb` (`local_db.rs`) y `LanStore` (`main.rs`), agregar endpoint `POST /lan/pending/quarantine` y `GET /lan/pending/quarantine` (con botón `POST /lan/pending/retry-quarantine`) que mueva una operación rechazada con error `4xx` permanente (tras **5 intentos** espaciados con backoff, nunca por dependencia previa fallida) de `pendingOps` activa a una lista persistida `quarantinedOps` en SQLite (`sync_outbox.status = 'QUARANTINE'`), **sin borrar jamás su payload**.
     - En `PosAppShell.tsx:1126-1155`, eliminar el ACK destructivo de 3 intentos a `localStorage` y mostrar un badge de alerta ámbar/rojo cuando `quarantinedOpsCount > 0` permitiendo reintentar o exportar respaldo `.db`/`.csv`.
- **Verificación obligatoria post-WP:**
  - `npm run test:unit` (nuevo `tests/syncOutboxBatchReconciliation.test.ts` cubriendo: jornada completa offline con apertura de turno el día D1 a las 23:40 y reconexión el día D2 a las 08:00 conservando fecha D1, remapeo de `sesion_id`, deduplicación de `ENTRADA` F7 por `idempotency_key`, preservación de `[REF-OFFLINE: ...]` y freno de dependencia sin pérdida a `dead_letter`).
  - `cargo test --manifest-path src-tauri/Cargo.toml` (ciclo de cuarentena y reintento en `LanStore` + `LocalPosDb`).
  - `npm run typecheck` y prueba E2E manual completa: operar Caja Principal + Comandera 100% sin internet (abrir turno, mesas, grupos 3 niveles, domicilios contraentrega, cobros, F7/F8, Corte X), reconectar cable de internet y verificar en Supabase cero duplicados, cero pérdidas, fecha contable exacta y cuadre idéntico al ticket térmico local.

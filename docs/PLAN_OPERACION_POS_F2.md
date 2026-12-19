# PLAN DE OPERACIÓN POS FASE 2 — DIAGNÓSTICO Y PAQUETES ATÓMICOS (CARBON -> HELIUM MEDIUM)

> **Proyecto:** ELIANA POS / La Finca  
> **Mapa base auditado:** `docs/PROJECT_CONTEXT.md`  
> **Objetivo:** Plan determinista y libre de ambigüedades dividido en **9 Paquetes de Trabajo Atómicos (`WP-01` a `WP-09`)** ejecutables en hilos aislados por **Helium Medium**, preservando intacto el motor de Grupos de 3 niveles (`TODAS` | `MENÚ DEL DÍA` | `GRUPOS`, `Bandeja sola`, `__GROUP_META__`, consolidación de ítems planos y notas limpias sin duplicar tags) y todos los invariantes fiscales, antifraude y multiplataforma (Next.js + Tauri Desktop + Capacitor APK).

---

## 1. Diagnóstico de Causa Raíz (Con Evidencia Real del Código)

### REQ-01 — Reenvío e impresión indebida de comandas al cobrar en Caja Principal (`P0 CRÍTICO`)
- **Archivos y funciones/RPCs auditados:**
  - `src-tauri/src/main.rs` (`LanStore::apply_action` rama `"ABRIR_O_AGREGAR_ORDEN"`, líneas `1465-1618`).
  - `components/pos/PosCheckoutModal.tsx` (`handlePrimaryRightAction`, líneas `687-690`) y `components/pos/PosAppShell.tsx` (`<PosCheckoutModal hasPendingKitchenItems={...} />` líneas `5079-5084`; `<PosUncommandedKitchenModal />` líneas `5259-5339`).
  - `supabase/migrations/20261204170000_pos_zero_latency_db_engine_and_rpcs.sql` (`rpc_pos_enviar_comanda`, líneas `427-487`) y `supabase/migrations/20261217160000_grupos_f1_tres_niveles_y_bandeja_sola.sql` (`rpc_facturar_orden`, líneas `676-1063`).
  - `app/api/pos/route.ts` (`GET /api/pos` líneas `765-781`; `CONFIRMAR_IMPRESION_REMOTA` líneas `4072-4081`) y `supabase/migrations/20261209210000_menu_principio_trazabilidad_comanderas_y_pins.sql` (`rpc_reclamar_impresiones_pendientes`, líneas `330-350`).
- **Causa raíz comprobada (3 fallos encadenados):**
  1. **Secuestro de UUID en `LanStore :4545` que impide sincronizar `ENVIAR_COMANDA` a Supabase:** Cuando una comandera abre mesa por LAN (`ComanderoMobileApp.tsx:497-528`), envía un UUID v4 válido (`orden_id: newUuid`). En `src-tauri/src/main.rs:1536-1565`, al no existir aún en `root["ordenes"]`, Rust **descarta `existing_id`** y lo reemplaza por `off-ord-{ts}-{seq}`, pero en la línea `1613` (`if existing_id.is_empty()`) **omite insertar `temp_orden_id`** porque `existing_id` no venía vacío. La comandera guarda `idMapRef[newUuid] = "off-ord-..."`, imprime por `/lan/print` y encola `ENVIAR_COMANDA` con `orden_id: "off-ord-..."`. Al drenar `SYNC_OUTBOX_BATCH` (`PosAppShell.tsx:1058`), `idMap` nunca mapea `"off-ord-..." -> newUuid`, `rpc_pos_enviar_comanda` falla el cast `::UUID` y los ítems quedan en Supabase como `estado_comanda = 'PENDIENTE'` aunque ya fueron impresos y atendidos.
  2. **Intercepción forzosa al pulsar Cobrar (`F12` -> `Enter`):** `PosCheckoutModal.tsx:687` bloquea el cobro si `hasPendingKitchenItems` es `true` y abre `PosUncommandedKitchenModal.tsx` con autofoco a los `30ms` en el input (`línea 44`), donde el siguiente `Enter` (`líneas 78-81`) dispara `ENVIAR_COMANDA` e imprime `COMANDA COCINA` (`PosAppShell.tsx:5269-5332`). Además, `rpc_pos_enviar_comanda` (`línea 453`) marca y devuelve **todos** los ítems `PENDIENTE` sin filtrar `requiere_comanda = true`.
  3. **Fuga en `pos_cola_impresion`:** En `app/api/pos/route.ts:778-779`, cualquier `GET /api/pos` de Caja Principal sin `claim_print=1` recibe `impresionesRpc` sin reclamarlas atómicamente; `rpc_reclamar_impresiones_pendientes` (`línea 339`) no filtra por `fecha` actual ni TTL, y `CONFIRMAR_IMPRESION_REMOTA` escribe `estado = 'IMPRESA'` (`línea 4077`) frente al estándar `'IMPRESO'`.
- **Riesgos de regresión:** No romper la impresión legítima de comandas remotas 4G (`ENCOLAR_IMPRESION_COMANDA` con `claim_print=1`) ni dejar de ofrecer envío opcional cuando un cajero en mostrador sí quiera comandar ítems recién agregados antes de cobrar.

---

### REQ-02 — Falta de confirmación previa antes de enviar comanda (`ENVIAR_COMANDA`) (`P0 CRÍTICO`)
- **Archivos y funciones auditados:**
  - `components/pos/PosAppShell.tsx` (`requestEnviarComanda`, líneas `1611-1627`), `hooks/pos/usePosOrderMutations.ts` (`handleEnviarComanda`, líneas `1529-1650`).
  - `components/comandero/ComanderoOrderScreen.tsx` (`handleTriggerSendComanda`, líneas `655-667`, `1531-1615`) y `components/comandero/ComanderoMobileApp.tsx` (`handleSendComanda`, líneas `1208-1346`).
- **Causa raíz comprobada:** Tanto en POS F1 como en Comandero APK, si no hay grupos `EN_CONSTRUCCION` y existen ítems `PENDIENTE` comandables, pulsar `Comandar` ejecuta `handleEnviarComanda` / `onSendComanda` de forma inmediata sin mostrar el resumen previo de lo que saldrá hacia cocina. Además, `ComanderoMobileApp.tsx:1223-1227` no consulta `pos_categorias.requiere_comanda` ni roles `LLEVAR` de Menú del Día (a diferencia de `usePosOrderMutations.ts:270-283`).
- **Riesgos de regresión:** Evitar doble modal encadenado cuando existan grupos `EN_CONSTRUCCION` (`incompleteGroupPrompt` / `incompleteSendModal`) y mantener navegación rápida con `Enter` / `Escape` en POS Desktop.

---

### REQ-03 — Bug de "rebote" visual al eliminar ítems del ticket en POS y Comandera (`P0 CRÍTICO`)
- **Archivos y funciones auditados:**
  - `hooks/pos/usePosOrderMutations.ts` (`enqueueOrderMutation` líneas `250-268`; `handleAnularItem` líneas `1242-1294`; consolidación de grupos líneas `923-941`).
  - `components/pos/PosAppShell.tsx` (`applyPosPayload` líneas `597-606`; `fetchPosState` líneas `684-711`).
  - `lib/posOptimisticEngine.ts` (`removeOptimisticPendingItem` líneas `418-428`; `mergeServerSnapshotRespectingInFlight` líneas `619-648`).
  - `components/comandero/ComanderoMobileApp.tsx` (`syncFromServer` líneas `167-246`; `waitComanderoLanChange` líneas `260-305`; `handleRemoveItem` líneas `1118-1147`).
  - `src-tauri/src/main.rs` (`LanStore::write_state` + `apply_pending_overlay`, líneas `450-544` y `672-710`).
- **Causa raíz comprobada (2 condiciones de carrera):**
  1. **Respuesta tardía de un `GET` iniciado antes del clic de borrado:** El polling periódico (`fetchPosState('live')` cada `3.5s` o `syncFromServer` cada `2.5s`) inicia un `GET` en `T0` cuando el ítem aún existe. En `T1` el usuario borra el ítem (`removeOptimisticPendingItem`) y el `POST ANULAR_ITEM_ORDEN` termina rápido en `T2` (en `5-150ms`), limpiando en `finally` `inFlightOrderIdsRef.delete(orderKey)` e `inFlightMutationsRef = 0`. En `T3` aterriza el `GET` viejo de `T0`; como ya no hay mutaciones `inFlight`, `applyPosPayload` (`PosAppShell.tsx:599`) y `ComanderoMobileApp.tsx:231` sobreescriben `ordenes` con la foto vieja y **el ítem resucita** durante `0.4s–3.5s` hasta el siguiente `GET`.
  2. **Desfase Cloud vs `LanStore :4545`:** En `PosAppShell.tsx:703-710`, Caja Principal ejecuta `applyPosPayload(data)` con la foto de Supabase **antes** de que `SYNC_OUTBOX_BATCH` termine de subir un `ANULAR_ITEM_ORDEN` originado en LAN, pisando temporalmente el borrado local.
- **Riesgos de regresión:** Si el backend devuelve error real (ej. `403` o fallo de validación), el tombstone debe revertirse de inmediato para no ocultar un ítem que no pudo borrarse.

---

### REQ-04 — Filtros de mesas (`TODAS`, `ASIGNADAS A MÍ`, `OCUPADAS`, `LIBRES`), autoasignación y bloqueo de reasignación (`P1 ALTO`)
- **Archivos y funciones auditados:**
  - `components/comandero/ComanderoTablesScreen.tsx` (`TableFilter`, líneas `37`, `93-107`, `228-249`).
  - `src-tauri/src/main.rs` (`ABRIR_O_AGREGAR_ORDEN` líneas `575-617` y `1563-1611`).
  - `lib/posMultiTerminal.ts` (`COMANDERO_FORBIDDEN_ACTIONS`, líneas `6-53`), `app/api/pos/route.ts` (`ASIGNAR_MESERO_ORDEN` línea `2612`, `CAMBIAR_CANAL_ORDEN` línea `3011`, `UNIR_MESAS` línea `3367`) y `app/api/pos/comandero-bridge/route.ts` (`CAMBIAR_CANAL_ORDEN` línea `1017`, `UNIR_MESA_CONTIGUA` línea `1056`).
- **Causa raíz comprobada:**
  1. `ComanderoTablesScreen.tsx:229-234` usa la etiqueta `Mis Mesas` (`MIS_MESAS`) y orden `Todas / Mis Mesas / Libres / Ocupadas` en vez de `TODAS`, `ASIGNADAS A MÍ`, `OCUPADAS`, `LIBRES` (y `PosAppShell.tsx` en modo `isComanderoMode` carece de estos filtros en `F2: MESAS`).
  2. En modo LAN offline (`src-tauri/src/main.rs:609-612, 1600-1607`), `LanStore` marca la mesa `OCUPADA` pero **no asigna `mesero_actual`** en `pos_mesas` ni `creado_por_usuario` en `new_ord`.
  3. `ASIGNAR_MESERO_ORDEN` no está incluido en `COMANDERO_FORBIDDEN_ACTIONS`, y `LanStore :4545` / `/api/pos` permiten `CAMBIAR_CANAL_ORDEN` / `UNIR_MESAS` desde `COMANDERO` sin verificar titularidad ni autorización.
- **Riesgos de regresión:** Preservar la facultad de Caja Principal/Auxiliar (`CAJA_COBRO`) y Administradores (`acceso_admin_total`) para reasignar o trasladar cualquier mesa.

---

### REQ-05 — Pestaña Tickets filtrada por usuario + Modo Solo Lectura hermético (`403`) en mesas ajenas (`P1 ALTO`)
- **Archivos y funciones auditados:**
  - `components/comandero/ComanderoTablesScreen.tsx` (`ordenesMostradorAbiertas`, líneas `83-91` y `280-300`).
  - `components/comandero/ComanderoOrderScreen.tsx` (`isForeignOrder`, líneas `753-770`, `1085-1121`, `1287-1332`).
  - `components/pos/PosAppShell.tsx` (`ordenesAbiertas` línea `1243`, tira de tickets línea `3581`, `isForeignComanderoOrder` línea `1427`).
  - `app/api/pos/comandero-bridge/route.ts` (`isSameOwnerOrAdmin` líneas `354-365`; `ENVIAR_COMANDA` líneas `1086-1116`), `app/api/pos/route.ts` (`líneas 923-965`) y `src-tauri/src/main.rs` (`LanStore::apply_action`).
- **Causa raíz comprobada:**
  1. En `ComanderoTablesScreen.tsx:83-91`, la vista `Para Llevar` lista los tickets abiertos de **todos** los usuarios (y no existe pestaña unificada `Mis Tickets` filtrada por el usuario autenticado; igual ocurre en la tira `ticketStripRef` de `PosAppShell.tsx:3581` cuando `isComanderoMode = true`).
  2. En `ComanderoOrderScreen.tsx`, aunque existe el banner `isForeignOrder` (`línea 753`), los botones `-`/`+` y `+Nota` en tarjetas del catálogo (`líneas 1088-1120`) y los botones `-`/`+`, `Nota` y `Trash2` dentro del sheet de resumen (`líneas 1289-1330`) **no están deshabilitados ni ocultos** cuando `isForeignOrder === true`.
  3. En backend, `comandero-bridge/route.ts:1086` (`ENVIAR_COMANDA`) **no invoca `isSameOwnerOrAdmin`**, `/api/pos` (`route.ts:924`) no valida propiedad del mesero cuando `isComanderoReq === true`, y `LanStore :4545` (`main.rs`) carece de validación `403` por propietario.
- **Riesgos de regresión:** Permitir siempre en modo solo lectura consultar el detalle y ejecutar `IMPRIMIR_PRECUENTA`, y permitir edición completa a usuarios con `acceso_admin_total`.

---

### REQ-06 — Búsqueda instantánea de mesa por número (sin clic) + auto-scroll + navegación con flechas (`P1 ALTO`)
- **Archivos y funciones auditados:**
  - `components/comandero/ComanderoTablesScreen.tsx` (líneas `203-464`).
  - `hooks/pos/usePosKeyboardNavigation.ts` (bloque `activeTab === 'MESAS'`, líneas `663-758`) y `components/pos/PosAppShell.tsx` (líneas `4573-4680`).
- **Causa raíz comprobada:**
  1. `ComanderoTablesScreen.tsx` no tiene input de búsqueda por número de mesa, ni captura global de dígitos en teclado físico, ni navegación con flechas `↑ ↓ ← →`, ni ` refs` con `scrollIntoView`.
  2. En `usePosKeyboardNavigation.ts:665`, el cálculo de columnas del grid de mesas usa `w >= 1280 ? 6 : w >= 768 ? 5 : w >= 640 ? 4 : 2`, mientras que el CSS real en `PosAppShell.tsx:4613` es `grid-cols-2 sm:grid-cols-3 md:grid-cols-4 xl:grid-cols-6` (`2 / 3 / 4 / 6`), desalineando `ArrowUp`/`ArrowDown` en tablets y laptops. Además, `mesasNavZone` inicia en `'NONE'`, creando una parada fantasma al pulsar la primera flecha, y no captura dígitos directos para saltar a la mesa `N`.
- **Riesgos de regresión:** En dispositivos táctiles/APK el input de mesa **no** debe tener `autoFocus` para no abrir el teclado virtual automáticamente al entrar al plano; la captura sin clic debe operar por listener `keydown` cuando el usuario pulsa teclas físicas.

---

### REQ-07 — Listado de comandas enviadas y estado (`Cobrado` / `Sin cobrar`) (`P1 ALTO`)
- **Archivos y funciones auditados:**
  - `components/comandero/ComanderoMyMovementsModal.tsx` (líneas `12-340`).
  - `app/api/pos/mis-movimientos/route.ts` (líneas `55-105`).
- **Causa raíz comprobada:** El modal y endpoint actuales clasifican en 4 estados técnicos (`GENERADO`, `COMANDADO`, `COBRADO`, `CANCELADO`), no ofrecen filtro rápido `Sin cobrar` (`ABIERTA`/`PRECUENTA` comandadas) vs `Cobrado` (`FACTURADA`), no totalizan cuánto tiene el mesero pendiente por cobrar en mesas abiertas, y fallan si la comandera opera solo por Wi-Fi LAN sin salida a Cloud (`fetch` directo a `/api/pos/mis-movimientos` sin fallback a `state.ordenes` de `LanStore`).
- **Riesgos de regresión:** Conservar exportación PDF existente en `ComanderoMyMovementsModal.tsx` y autenticación dual (cookie POS + `X-Eliana-Device-Token`).

---

### REQ-08 — Notas por ítem y nota general del ticket desde Comanderas y POS hasta 58mm y KDS (`P1 ALTO`)
- **Archivos y funciones auditados:**
  - `components/comandero/ComanderoOrderScreen.tsx` (líneas `1409-1479`), `components/comandero/ComanderoMobileApp.tsx` (`handleUpdateNote`, líneas `1084-1116`).
  - `components/pos/PosAppShell.tsx` (`notaItemTarget`, líneas `5623-5700`), `app/api/pos/route.ts` (`ACTUALIZAR_NOTA_ITEM`, líneas `2638-2649`), `app/api/pos/comandero-bridge/route.ts` (líneas `737-758`), `src-tauri/src/main.rs` (líneas `688-691`, `1690-1693`).
  - `lib/posHardwareBridge.ts` (`formatThermalTicket`, líneas `144-220`), `lib/thermal58Layout.ts` (`extractThermalManualNote`, líneas `144-148`, `236-254`) y `components/cocina/KitchenKanbanBoard.tsx` (líneas `343-441`).
- **Causa raíz comprobada:**
  1. **Nota por ítem en POS LAN:** `PosAppShell.tsx:5634` envía `ACTUALIZAR_NOTA_ITEM` **sin `orden_id`** y sin actualización optimista; como `LanStore` (`main.rs:678, 1677`) busca primero por `orden_id`, en modo LAN/Offline la edición de nota desde POS se pierde. Además, en `ComanderoOrderScreen.tsx:1341-1365` no se permite añadir aclaración o ver edición clara, y hay que preservar `formatGroupSelectionsNote` en ítems con `__GROUP_META__`.
  2. **Nota general del ticket:** `pos_ordenes.observaciones` ya existe en PostgreSQL y en `PosOrden` (`components/pos/types.ts:172`), pero **no existe UI ni acción `ACTUALIZAR_NOTA_ORDEN`** en `ComanderoOrderScreen.tsx`, `PosAppShell.tsx`, `/api/pos`, `comandero-bridge` ni `LanStore`. Tampoco se imprime `notaGeneral` en `formatThermalTicket` (`lib/posHardwareBridge.ts:190-202`) ni se muestra `o.observaciones` en las tarjetas de `KitchenKanbanBoard.tsx:343-359`. Por último, `rpc_pos_enviar_comanda` (`20261204170000:448-452`) concatenaba `p_nota_general` dentro de `notas_comanda` de cada ítem, ensuciando las notas individuales.
- **Riesgos de regresión:** Nunca alterar ni duplicar los tags de grupo (`[Grupo: Opción]`) al editar `notas_comanda`; usar siempre `extractManualNoteFromComanda` y `formatGroupSelectionsNote` cuando el ítem tenga `__GROUP_META__`, y mantener `cancelado_motivo` separado de `observaciones`.

---

### REQ-09 — Delay perceptible al cambiar de mesera en Comanderas (`P1 ALTO`)
- **Archivos y funciones auditados:**
  - `components/comandero/ComanderoMobileApp.tsx` (`onSwitchWaiter` líneas `1673-1680`; `onLogoutWaiter` líneas `1706-1712`).
  - `components/pos/PosAppShell.tsx` (`cajeroNombre` líneas `534-536`; `executePosAction` línea `1007`; `handleCloseUserSessionOnly` líneas `2603-2621`; `PosWaiterPinGate` líneas `2669-2706`).
  - `components/pos/PosWaiterPinGate.tsx` (`onChange` + `handleVerifyPin`, líneas `90-115` y `306-318`) y `components/comandero/ComanderoPinScreen.tsx` (líneas `65-87`).
- **Causa raíz comprobada:**
  1. **Doble salto obligatorio por pantalla de descanso (`Standby`):** Tanto `ComanderoMobileApp.tsx:1679, 1711` (`setIsStandby(true)`) como `PosAppShell.tsx:2608` (`setStandbyMode(true)`) fuerzan la pantalla `ElianaBrandStandbyScreen` al pulsar "Cambiar de Mesero / Cerrar Sesión", obligando a un toque/espera extra antes de ver los usuarios.
  2. **Doble hashing SHA-256 y recreación de callbacks:** En `PosWaiterPinGate.tsx:311-317`, `hashWaiterPin` se ejecuta asíncronamente en cada `onChange` con `length >= 4` sin cancelar ni bloquear el `submit` concurrente; y en `PosAppShell.tsx:534`, cambiar `activeWaiter` muta `cajeroNombre`, recreando `executePosAction` y disparando efectos dependientes.
- **Riesgos de regresión:** Conservar un botón explícito o auto-bloqueo por inactividad hacia `Standby` (`autoBloqueoMeseroSegundos`), pero hacer que el botón **"Cambiar Mesera"** abra directamente el selector de usuarios en `<16ms` reutilizando `operarios`, `productos`, `zonas` y `mesas` en RAM.

---

### REQ-10 — Depuración UI: `"Comandero · $0 Caja"` y corte en numeración consecutiva de usuarios (`P1 ALTO`)
- **Archivos y líneas exactas comprobadas:**
  - `components/pos/PosWaiterPinGate.tsx:172-174`: Renderiza literalmente `<span ...>Comandero · $0 Caja</span>`.
  - `components/pos/PosWaiterPinGate.tsx:402-412`: Condición `{idx < 9 && (<span>{idx + 1}</span>)}` que **corta la numeración a partir del usuario #10** (`idx >= 9`), sumado al listener `línea 146` (`/^[1-9]$/`) que solo acepta un dígito.
  - `components/comandero/ComanderoPinScreen.tsx:280-296`: Las tarjetas de usuario en el APK no muestran el número consecutivo `1..N`.
- **Riesgos de regresión:** Ninguno; cambio puramente presentacional y de buffer numérico de selección rápida.

---

### REQ-11 — Domicilios: captura manual con `$0` inicial, retiro de distancia automática, flujo "Pago inmediato vs Contraentrega" y brecha fiscal 8% (`P1 ALTO`)
- **Archivos y funciones/RPCs auditados:**
  - `components/pos/PosAppShell.tsx` (`domCostoEnvio` línea `408`; pestaña `DOMICILIOS` líneas `4804-4893`; `showDomicilioModal` y llamada a `/api/pos/distancia-domicilio` líneas `5865-5966`).
  - `hooks/pos/usePosOrderMutations.ts` (`handleCrearDomicilio`, líneas `2142-2272`; `abrirModalCobro` líneas `1750-1781`).
  - `lib/impoconsumoCalculator.ts` (líneas `41-61`) vs `supabase/migrations/20261217160000_grupos_f1_tres_niveles_y_bandeja_sola.sql` (`rpc_facturar_orden`, líneas `740-769` y `1036-1056`).
  - `supabase/migrations/2026112101_fase1_ola1_esquema_integridad_indices.sql` (`pos_ordenes_estado_check`, líneas `78-82`) y `components/pos/PosCashCutView.tsx`.
- **Causa raíz comprobada:**
  1. **Fricción y valor por defecto erróneo en UI:** `domCostoEnvio` inicia quemado en `4000` (`PosAppShell.tsx:408`), exige llenar nombre/teléfono/dirección antes de poder agregar platos (`usePosOrderMutations.ts:2143`), muestra dirección origen quemada (`PosAppShell.tsx:5873`) e invoca `/api/pos/distancia-domicilio` (`línea 5930`).
  2. **Brecha fiscal en `rpc_facturar_orden` sobre `costo_domicilio`:** Mientras `lib/impoconsumoCalculator.ts:42-43` sí suma `costoDomicilio` a `brutoGravado8` (`8%` incluido), `rpc_facturar_orden` (`20261217160000:740-762, 866, 1046`) calcula `v_impuesto_total` y `ventas_diarias.venta_bruta` **solo desde `pos_orden_items`**, omitiendo el `8%` de impoconsumo del domicilio propio y dejando `venta_bruta` descuadrada frente a `gran_total` en `ventas_diarias`.
  3. **Inexistencia de despacho Contraentrega sin cobro anticipado:** Hoy al pulsar `Cobrar` en un domicilio solo se abre `PosCheckoutModal` (`FACTURAR_ORDEN`), lo que obliga a registrar el pago antes de que salga el domiciliario o dejar la orden `ABIERTA` sin comprobante formal de contraentrega ni alerta en el cierre de caja.
- **Decisión arquitectónica justificada para Contraentrega:**
  - Reutilizar `pos_ordenes.estado = 'PRECUENTA'` combinado con `pos_ordenes.estado_domicilio = 'EN_DOMICILIO_POR_COBRAR'` (sin alterar `pos_ordenes_estado_check`).
  - **Justificación:** `rpc_pos_snapshot_delta` (`WHERE estado IN ('ABIERTA','PRECUENTA')`), `PosAppShell` (`ordenesAbiertas`), `LanStore :4545` y `rpc_facturar_orden` mantienen viva y visible la orden entre turnos sin sumar un solo peso a `pos_orden_pagos`, `ventas_diarias` ni `rpc_calcular_cierre_caja`, y sin abrir el cajón monedero hasta que el domiciliario regrese y la cajera liquide el medio de pago real.
- **Riesgos de regresión:** Garantizar que el cajón RJ11 (`openCashDrawer`) **jamás** se dispare al despachar en contraentrega ni al cobrar por transferencia/datáfono (`pago_efectivo === 0`).

---

### REQ-12 — Servicio Voluntario (Propina `0%` / `10%` / Manual) oculto por defecto y visibilidad en precuenta/arqueo (`P1 ALTO`)
- **Archivos y funciones/RPCs auditados:**
  - `lib/posConfig.ts` (`DEFAULT_ELIANA_POS_CONFIG.habilitaPropinas`, líneas `105-106`).
  - `components/pos/PosCheckoutModal.tsx` (cálculo y UI de propina, líneas `228-269`, `845-870`, `1387-1433`).
  - `lib/impoconsumoCalculator.ts` (`propina0`, línea `60`), `lib/posHardwareBridge.ts` (`formatThermalTicket`, líneas `249-284`), `PosCashCutView.tsx` y `rpc_facturar_orden` / `rpc_calcular_cierre_caja`.
- **Causa raíz comprobada:**
  1. `rpc_facturar_orden` (`líneas 691, 867, 1036`), `pos_orden_pagos.propina_monto`, `calcularDiscriminacionImpoconsumo` y `rpc_calcular_cierre_caja` (`propinasPorMesero`, `líneas 430-438`) **ya soportan contablemente la propina al `0%` excluida de `ventas_diarias`**.
  2. Sin embargo, en `lib/posConfig.ts:105-106`, `habilitaPropinas` viene en **`false`** por defecto (`porcentajePropinaSugerida: 0`), ocultando por completo el bloque en `PosCheckoutModal.tsx:1387`.
  3. Además, en `PosCheckoutModal.tsx:265` `baseCobroActual` usa `subtotalPendiente` (correcto, excluye `costo_domicilio`), pero la etiqueta dice `"Propina:"` en lugar de **"Servicio Voluntario (0%)"**, la precuenta no muestra el valor sugerido informativo (`10%`), y `PosCashCutView.tsx` no destaca en tarjeta/resumen visible las propinas recaudadas del turno separadas de la venta neta.
- **Riesgos de regresión:** La precuenta nunca debe persistir `propina > 0` en `pos_ordenes` (solo mostrar sugerencia informativa si está habilitada); `pos_ordenes.propina` y `pos_orden_pagos.propina_monto` solo se graban con lo confirmado en `PosCheckoutModal`, manteniendo `0%` impoconsumo y `0` impacto en `ventas_diarias`.

---

## 2. Dudas Bloqueantes (Máximo 3, con Valor por Defecto Sensato)

1. **Comportamiento exacto al pulsar Cobrar (`F12`) cuando aún existen ítems `PENDIENTE` comandables (`REQ-01`):**
   - *Ambigüedad:* Si en Mostrador o Salón el cajero agregó un plato y pulsa `F12` sin haber pulsado `Comandar`, ¿debe facturar directo sin imprimir comanda o permitir envío opcional?
   - **Valor por defecto a implementar:** Facturar **nunca** envía ni reimprime comandas automáticamente. Si hay ítems `PENDIENTE` con `requiere_comanda = true`, `PosCheckoutModal` muestra un aviso discreto no bloqueante con un botón secundario opcional `"Comandar pendientes nuevos (N)"`, manteniendo el foco principal (`Enter`) en **Cobrar sin comandar**; al ejecutar `rpc_facturar_orden`, cualquier ítem `PENDIENTE` restante pasa a `ENTREGADO` sin encolar impresiones.

2. **Alcance de la restricción de mover/unir mesas en terminales `COMANDERO_SALON` (`REQ-04` / `REQ-05`):**
   - *Ambigüedad:* ¿El mesero en `COMANDERO_SALON` tiene prohibido mover/unir incluso sus propias mesas, o solo reasignar mesero y tocar mesas de otros meseros?
   - **Valor por defecto a implementar:** En `COMANDERO_SALON` se bloquea al `100%` (`403` + oculto en UI) reasignar mesero (`ASIGNAR_MESERO_ORDEN`), mover/unir mesas de otro mesero y mover/unir mesas sin autorización; todo traslado o unión de mesas se centraliza en Caja o usuario con `acceso_admin_total` / PIN de Supervisor.

3. **Política de Corte X vs Corte Z cuando hay domicilios en `EN_DOMICILIO_POR_COBRAR` (`REQ-11`):**
   - *Ambigüedad:* Si al cerrar turno hay un domiciliario en ruta con un pedido contraentrega pendiente de liquidar, ¿se bloquea el cierre o solo se alerta?
   - **Valor por defecto a implementar:** `PosCashCutView` muestra alerta destacada con conteo y monto total en la calle: en **Corte X (cambio de turno)** exige confirmación explícita y traspasa las órdenes vivas al turno entrante; en **Corte Z (cierre definitivo diario)** bloquea la ejecución hasta que cada domicilio contraentrega sea cobrado o anulado con PIN de supervisor.

---

## 3. Plan de Trabajo Atómico para Helium Medium (`WP-01` a `WP-09`)

---

### `WP-01` — Blindaje Anti-Reenvío de Comandas al Cobrar, UUID Canónico en `LanStore` y Cola de Impresión
- **Requerimientos cubiertos:** `[REQ-01]`
- **Dependencias previas:** `Ninguna`
- **Archivos a modificar / crear:**
  - `supabase/migrations/20261219100000_wp01_comandas_cobro_y_cola_impresion.sql` *(crear)*
  - `src-tauri/src/main.rs` *(modificar)*
  - `app/api/pos/route.ts` *(modificar)*
  - `app/api/pos/comandero-bridge/route.ts` *(modificar)*
  - `components/pos/PosCheckoutModal.tsx` *(modificar)*
  - `components/pos/PosAppShell.tsx` *(modificar)*
  - `tests/posCheckoutNoResendComanda.test.ts` *(crear)*
- **Fuera de alcance (NO tocar):**
  - `lib/posGroupComposerEngine.ts`, `lib/impoconsumoCalculator.ts`, `lib/colombianTaxEngine.ts`, `lib/supervisorAuth.ts` y toda la lógica de composición de grupos `TODAS | MENÚ DEL DÍA | GRUPOS`.
- **Especificación paso a paso:**
  1. **SQL / RPCs (`20261219100000_wp01_comandas_cobro_y_cola_impresion.sql`):**
     - Reemplazar `public.rpc_pos_enviar_comanda(p_orden_id UUID, p_nota_general TEXT DEFAULT '')` (`SECURITY DEFINER`) para que **solo** actualice a `COMANDADO` los ítems con `i.estado_comanda = 'PENDIENTE'` que requieran comanda:
       - Excluir si `i.componentes_compuesto` contiene `{"grupo":"MENU_ROL","opcion":"LLEVAR"}`.
       - Incluir si contiene `MENU_ROL` en `('PRINCIPIO','SOPA')`, o `COALESCE(pv.requiere_comanda, pc.requiere_comanda, UPPER(BTRIM(COALESCE(i.categoria,''))) NOT IN ('BEBIDAS','DESECHABLES','INSUMOS')) = TRUE` (haciendo `LEFT JOIN productos_venta pv` y `LEFT JOIN pos_categorias pc ON UPPER(BTRIM(pc.nombre)) = UPPER(BTRIM(i.categoria))`).
       - No concatenar `p_nota_general` en `pos_orden_items.notas_comanda`; si `BTRIM(p_nota_general) <> ''`, guardarla únicamente en `pos_ordenes.observaciones` si no estaba ya presente.
     - Actualizar `public.rpc_facturar_orden(p_payload JSONB)` conservando íntegra la versión de `20261217160000` (incluyendo descuento de stock de `producto_ref_id` secundarios sin `__GROUP_META__`), agregando al cerrar la orden: `UPDATE public.pos_orden_items SET estado_comanda = 'ENTREGADO' WHERE orden_id = v_orden_id AND estado_comanda = 'PENDIENTE';` (sin tocar `comandado_at` ni insertar en `pos_cola_impresion`).
     - Actualizar `public.rpc_reclamar_impresiones_pendientes(p_limit INT DEFAULT 20)` filtrando `WHERE estado = 'PENDIENTE' AND fecha = (NOW() AT TIME ZONE 'America/Bogota')::DATE AND created_at >= NOW() - INTERVAL '2 hours'`.
  2. **Rust `LanStore` (`src-tauri/src/main.rs`):**
     - En `LanStore::apply_action` rama `"ABRIR_O_AGREGAR_ORDEN"` (`líneas ~1532-1618`): cuando `result_orden.is_null()`, verificar si `existing_id` tiene formato UUID (`len == 36` con guiones `8-4-4-4-12` hex); si es UUID válido, usar **`target_id = existing_id.clone()`** en vez de `format!("off-ord-{}-{}", ts, seq)`. Solo generar `off-ord-*` cuando `existing_id` esté vacío, insertando en ese caso `temp_orden_id` en `op_json`.
     - En `"ENVIAR_COMANDA"` (`líneas ~657-671` y `~1619-1670`): consultar el catálogo `root["productos"]` / `root["categorias"]` para marcar `COMANDADO` y retornar en `comandados` únicamente ítems `PENDIENTE` con `requiere_comanda != false`, evitando comandar bebidas/excluidos.
     - Agregar test unitario Rust `lan_store_preserves_client_uuid_on_new_order_and_commands_cleanly`.
  3. **API Next.js (`app/api/pos/route.ts` y `app/api/pos/comandero-bridge/route.ts`):**
     - En `app/api/pos/route.ts:778-780`: eliminar la rama `else if (impresionesRpc !== null && cajaNombre.toUpperCase().includes('PRINCIPAL'))` para que `impresionesRemotasPendientes` **solo** viaje cuando `claim_print=1` las reclamó con `FOR UPDATE SKIP LOCKED`.
     - En `app/api/pos/route.ts:4077`: actualizar `estado: 'IMPRESO'` (en lugar de `'IMPRESA'`).
     - En `app/api/pos/comandero-bridge/route.ts:1086-1116` (`ENVIAR_COMANDA`): delegar en `supabase.rpc('rpc_pos_enviar_comanda', { p_orden_id: orden_id, p_nota_general: '' })` para aplicar exactamente el mismo filtro `requiere_comanda`.
  4. **UI Checkout (`components/pos/PosCheckoutModal.tsx` y `components/pos/PosAppShell.tsx`):**
     - En `PosCheckoutModal.tsx:687-690`: eliminar el `if (hasPendingKitchenItems && onRequestSendComandaBeforePay) { onRequestSendComandaBeforePay(); return; }` del flujo de `handlePrimaryRightAction` (de modo que pulsar `Enter` o `Cobrar` **jamás** dispare ni abra modal de comanda).
     - Si `hasPendingKitchenItems === true`, renderizar en la cabecera del panel derecho de `PosCheckoutModal` una alerta compacta informativa (`"Hay N producto(s) sin comandar en cocina"`) con un botón secundario explícito `type="button"` (`"Enviar pendientes a cocina"`) que invoca `onRequestSendComandaBeforePay`, sin robar foco ni interceptar `Enter`.
     - En `PosAppShell.tsx:5273-5332` (`PosUncommandedKitchenModal`): filtrar `comandados.filter(doesOrderItemRequireComanda)` antes de llamar `safePrintTicket(..., 'COCINA')`; si `comandadosFiltrados.length === 0`, no imprimir tirilla vacía.
- **Verificación obligatoria post-WP:**
  - `npx tsc --noEmit`
  - `npm run test:unit`
  - `cargo test --manifest-path src-tauri/Cargo.toml`

---

### `WP-02` — Eliminación Determinista de Ítems sin "Rebote" Visual (Tombstones + Epoch)
- **Requerimientos cubiertos:** `[REQ-03]`
- **Dependencias previas:** `WP-01`
- **Archivos a modificar / crear:**
  - `lib/posOptimisticEngine.ts` *(modificar)*
  - `hooks/pos/usePosOrderMutations.ts` *(modificar)*
  - `components/pos/PosAppShell.tsx` *(modificar)*
  - `components/comandero/ComanderoMobileApp.tsx` *(modificar)*
  - `src-tauri/src/main.rs` *(modificar)*
  - `tests/posOptimisticTombstones.test.ts` *(crear)*
- **Fuera de alcance (NO tocar):**
  - `lib/posGroupComposerEngine.ts`, `PosCheckoutModal.tsx`, `rpc_facturar_orden`.
- **Especificación paso a paso:**
  1. **Motor Puro de Tombstones y Epoch (`lib/posOptimisticEngine.ts`):**
     - Definir `DeletedItemTombstone { ordenId: string; itemId: string; groupInstanceId?: string | null; deletedAtMs: number; expiresAtMs: number }` (`TTL = 15_000ms`).
     - Exportar helpers puros sin imports `next/*`:
       - `registerDeletedItemTombstone(map, params)`
       - `rollbackDeletedItemTombstone(map, itemId)`
       - `reconcileServerOrdersWithTombstonesAndInFlight(params: { localOrders: PosOrden[]; serverOrders: PosOrden[]; inFlightOrderIds: ReadonlySet<string>; tombstones: Map<string, DeletedItemTombstone>; fetchStartedAtMs: number; lastLocalMutationAtMs: number; nowMs?: number }): PosOrden[]`
     - Regla de reconciliación:
       1. Purgar tombstones expirados (`nowMs > expiresAtMs`).
       2. Si `orden.id` está en `inFlightOrderIds`, conservar la orden optimista local.
       3. Para toda orden del servidor: si un tombstone activo coincide por `it.id === t.itemId` (o por `group_instance_id`), **si el servidor ya no trae el ítem o lo trae `ANULADO` y `fetchStartedAtMs > t.deletedAtMs`**, confirmar y borrar el tombstone; **si el servidor aún lo trae `PENDIENTE` (foto vieja en vuelo o delay LAN->Cloud)**, filtrar/excluir el ítem de `orden.items` y recalcular totales con `recalculateOrderTotals`.
       4. Si `fetchStartedAtMs < lastLocalMutationAtMs` para una orden recién mutada localmente, no permitir que ítems eliminados reaparezcan.
  2. **Integración en POS (`hooks/pos/usePosOrderMutations.ts` y `components/pos/PosAppShell.tsx`):**
     - Crear `deletedItemTombstonesRef = useRef<Map<string, DeletedItemTombstone>>(new Map())` y `lastOrderMutationAtRef = useRef<number>(0)` en `PosAppShell.tsx` y pasarlos a `usePosOrderMutations`.
     - En `handleAnularItem` (`usePosOrderMutations.ts:1258`) y en la eliminación por consolidación de grupos (`línea 923`, `consPreview.removedItemId`): registrar tombstone **antes** de despachar `ANULAR_ITEM_ORDEN` (incluyendo tanto `item.id` local como `optimisticItemIdMapRef.current[item.id]` y `group_instance_id` si existe); en el `catch`, llamar `rollbackDeletedItemTombstone` + `fetchPosState('live')`.
     - En `fetchPosState` (`PosAppShell.tsx:690`): capturar `const fetchStartedAtMs = Date.now();` antes del `posFetch` y pasarlo a `applyPosPayload(data, fetchStartedAtMs)` para usar `reconcileServerOrdersWithTombstonesAndInFlight`.
  3. **Integración en Comandero (`components/comandero/ComanderoMobileApp.tsx`):**
     - Reemplazar el `new Set(prev.ordenes.map((o) => o.id))` global en `syncFromServer` (`línea 229`) y `waitComanderoLanChange` (`línea 289`) por `inFlightOrderIdsRef` granular por orden + `deletedItemTombstonesRef` + `fetchStartedAtMs`.
     - Registrar tombstone en `handleRemoveItem` (`línea 1125`), en `handleChangeQty` cuando `nextQty <= 0` (`línea 1063`) y en consolidación de grupos (`línea 987`), con rollback en caso de `!res.success`.
  4. **Rust `LanStore` (`src-tauri/src/main.rs`):**
     - En `apply_pending_overlay`: recopilar primero un `HashSet<String>` de todos los `item_id` con `ANULAR_ITEM_ORDEN` / `ELIMINAR_ITEM_PENDIENTE` pendientes en `preserved_ops`, de modo que `ABRIR_O_AGREGAR_ORDEN` nunca re-inserte como `PENDIENTE` un ítem cuyo borrado ya está encolado en `pendingOps`.
- **Verificación obligatoria post-WP:**
  - Tests unitarios en `tests/posOptimisticTombstones.test.ts` simulando: `GET` iniciado en `T0`, `DELETE` en `T1`, `ACK DELETE` en `T2`, llegada del `GET` viejo en `T3` (0 reapariciones) y rollback ante error `500`/`403`.
  - `npx tsc --noEmit`
  - `npm run test:unit`
  - `cargo test --manifest-path src-tauri/Cargo.toml`

---

### `WP-03` — Confirmación Previa antes de Comandar (`ENVIAR_COMANDA`) con Integración `EN_CONSTRUCCION`
- **Requerimientos cubiertos:** `[REQ-02]`
- **Dependencias previas:** `WP-01`
- **Archivos a modificar / crear:**
  - `lib/menuDelDiaClassifier.ts` *(modificar solo si se extrae helper puro `doesItemRequireKitchenComanda` compartido entre POS y Comandero)*
  - `components/pos/PosConfirmSendComandaModal.tsx` *(crear — cero imports `next/*`)*
  - `components/pos/PosAppShell.tsx` *(modificar)*
  - `hooks/pos/usePosOrderMutations.ts` *(modificar)*
  - `components/comandero/ComanderoOrderScreen.tsx` *(modificar)*
  - `components/comandero/ComanderoMobileApp.tsx` *(modificar)*
  - `tests/posConfirmSendComanda.test.ts` *(crear)*
- **Fuera de alcance (NO tocar):**
  - `lib/posGroupComposerEngine.ts` (solo consumir sus selectores existentes `deserializeGroupInstanceFromItem`, `extractManualNoteFromComanda`, `findIncompletePendingGroupInstances`, `promoteIncompleteGroupInstancesToComplete`).
- **Especificación paso a paso:**
  1. **Unificar predicado puro `doesItemRequireKitchenComanda`:**
     - Asegurar que tanto `usePosOrderMutations.ts` como `ComanderoOrderScreen.tsx` / `ComanderoMobileApp.tsx` usen exactamente la misma regla pura para filtrar los ítems `PENDIENTE` que realmente irán a cocina (`requiere_comanda`, roles `MENU_DIA`, exclusión de `LLEVAR` / `BEBIDAS` / `DESECHABLES` / `INSUMOS`).
  2. **Crear `components/pos/PosConfirmSendComandaModal.tsx` (compatible Desktop + Móvil/APK):**
     - Recibe: `isOpen`, `ordenLabel` (ej. `Mesa 4` o `Mostrador`), `pendingKitchenItems`, `incompleteGroups` (`PendingGroupInstanceSummary[]`), `initialNotaGeneral`, `themeMode`, `isSubmitting`, `onCompleteIncompleteGroup`, `onConfirmSend(params: { promoteIncomplete: boolean; notaGeneral: string; idempotencyKey: string })`, `onClose`.
     - Lista únicamente `pendingKitchenItems` mostrando: `cantidad x nombre_producto`, chips limpios de grupo (`parsedGroup.selections`) y nota manual limpia (`extractManualNoteFromComanda(it.notas_comanda)`), sin repetir tags `[Grupo: Opción]`.
     - Si `incompleteGroups.length > 0`, muestra en la cabecera del mismo modal la advertencia ámbar de ítems `EN_CONSTRUCCION` con botón `"Completar ahora"` y botón `"Confirmar y enviar así"` (eliminando doble modal).
     - Protección anti-doble-clic: genera `idempotencyKey` estable al abrir el modal (`cmd-${ordenId}-${Date.now()}`), bloquea botones mientras `isSubmitting === true` y soporta `Enter` para confirmar / `Escape` para cancelar.
  3. **Conectar en POS F1 y Comandero:**
     - En `PosAppShell.tsx` (`requestEnviarComanda`): cuando `forceResend === false` y existen `pendingKitchenItems.length > 0`, abrir `PosConfirmSendComandaModal` (integrando el aviso `incompleteGroups` dentro del modal). Si `pendingKitchenItems.length === 0`, conservar el flujo existente de `showReenviarComandaModal` o aviso `"Estos productos no requieren comanda en cocina"`.
     - En `ComanderoOrderScreen.tsx` (`handleTriggerSendComanda`): abrir el mismo sheet/modal de confirmación antes de disparar `onSendComanda(promoted, idempotencyKey, notaGeneral)`, propagando `idempotency_key` hasta `sendComanderoOpSmart(lanConfig, 'ENVIAR_COMANDA', ...)`.
- **Verificación obligatoria post-WP:**
  - `npx tsc --noEmit`
  - `npm run test:unit`

---

### `WP-04` — Propiedad de Mesas/Tickets en Comanderas, Filtros Rápidos y Solo Lectura (`403`)
- **Requerimientos cubiertos:** `[REQ-04, REQ-05]`
- **Dependencias previas:** `WP-01`
- **Archivos a modificar / crear:**
  - `lib/posMultiTerminal.ts` *(modificar)*
  - `app/api/pos/comandero-bridge/route.ts` *(modificar)*
  - `app/api/pos/route.ts` *(modificar)*
  - `src-tauri/src/main.rs` *(modificar)*
  - `components/comandero/ComanderoTablesScreen.tsx` *(modificar)*
  - `components/comandero/ComanderoOrderScreen.tsx` *(modificar)*
  - `components/comandero/ComanderoMobileApp.tsx` *(modificar)*
  - `components/pos/PosAppShell.tsx` *(modificar)*
  - `tests/comanderoOwnershipAndFilters.test.ts` *(crear)*
- **Fuera de alcance (NO tocar):**
  - `lib/rbacPermissions.ts` (respetar intacta la matriz RBAC general y `SUPER_ADMIN_USERNAMES`), `PosCheckoutModal.tsx`.
- **Especificación paso a paso:**
  1. **Regla pura de propiedad y permisos de terminal (`lib/posMultiTerminal.ts`):**
     - Añadir `'ASIGNAR_MESERO_ORDEN'`, `'CAMBIAR_CANAL_ORDEN'`, `'UNIR_MESAS'` y `'UNIR_MESA_CONTIGUA'` a `COMANDERO_FORBIDDEN_ACTIONS` (impidiendo reasignar o mover/unir mesas desde terminales `COMANDERO_SALON` sin autorización de Caja).
     - Exportar helper puro `isOrderOwnedByWaiter(orden: Pick<PosOrden, 'mesero_nombre' | 'cajero_nombre'> & { creado_por_usuario?: string | null }, waiterName: string, isAdmin?: boolean): boolean` (compara `mesero_nombre || creado_por_usuario` case-insensitive; `true` si `isAdmin`).
  2. **Enforcement `403` en Backend y `LanStore :4545`:**
     - `app/api/pos/comandero-bridge/route.ts`:
       - En `isSameOwnerOrAdmin` (`línea 354`): consultar `mesero_nombre, creado_por_usuario` en `pos_ordenes` y validar contra el usuario autenticado (salvo admin).
       - Añadir chequeo `isSameOwnerOrAdmin` con respuesta `403` en `ENVIAR_COMANDA` (`línea 1086`), y bloquear con `403` `CAMBIAR_CANAL_ORDEN`, `UNIR_MESA_CONTIGUA` y `ASIGNAR_MESERO_ORDEN` para operarios sin rol admin en `COMANDERO_SALON`.
     - `app/api/pos/route.ts`: cuando `isComanderoReq === true` y la acción muta una orden existente (`ABRIR_O_AGREGAR_ORDEN` con `orden_id` existente, `ACTUALIZAR_ITEM_PRECIO_CANTIDAD`, `ACTUALIZAR_ITEM_GRUPO_ORDEN`, `ACTUALIZAR_NOTA_ITEM`, `ANULAR_ITEM_ORDEN`, `ENVIAR_COMANDA`, `ANULAR_ORDEN_COMPLETA`), verificar titularidad en `pos_ordenes` y responder `403` si pertenece a otro mesero (salvo `ADMIN`/`GESTOR`).
     - `src-tauri/src/main.rs` (`LanStore::apply_action` y `apply_pending_overlay`):
       - Al crear orden nueva en `ABRIR_O_AGREGAR_ORDEN`, persistir siempre `"creado_por_usuario"` y `"mesero_nombre"` en la orden y `"mesero_actual"` en la mesa de `root["mesas"]`.
       - Si `rol_terminal == "COMANDERO"`, rechazar con `{"success": false, "code": "FOREIGN_ORDER_READONLY", "error": "Mesa asignada a otro mesero (solo lectura)."}` cualquier mutación, traslado o unión sobre órdenes cuyo `mesero_nombre` / `creado_por_usuario` no coincida con el mesero solicitante (y bloquear `ASIGNAR_MESERO_ORDEN` / `CAMBIAR_CANAL_ORDEN` / `UNIR_MESAS` en `COMANDERO`).
  3. **UI Comanderas (`ComanderoTablesScreen.tsx`, `ComanderoOrderScreen.tsx`, `ComanderoMobileApp.tsx`, `PosAppShell.tsx`):**
     - En `ComanderoTablesScreen.tsx` (y en `PosAppShell.tsx` pestaña `MESAS` cuando `isComanderoMode`): mostrar los 4 filtros rápidos en orden exacto: **`TODAS`**, **`ASIGNADAS A MÍ`**, **`OCUPADAS`**, **`LIBRES`**.
     - Añadir/ajustar la pestaña **`Mis Tickets`** en `ComanderoTablesScreen.tsx` (y filtrar `ordenesAbiertas` de `ticketStripRef` en `PosAppShell.tsx` cuando `isComanderoMode`) para que por defecto muestre **únicamente** los tickets abiertos (mesas y para llevar) del usuario autenticado.
     - En `ComanderoOrderScreen.tsx`: cuando `isForeignOrder === true`, mostrar banner fijo **"MODO SOLO LECTURA · Mesa asignada a [Mesero]"**, ocultar `Cambiar Mesa` / `Unir Mesa` en todos los comanderos de salón, y deshabilitar/ocultar los botones `-`, `+`, `+Nota`, `Nota` y `Trash2` tanto en las tarjetas de producto (`líneas 1086-1121`) como en el resumen del pedido (`líneas 1287-1332`), dejando habilitado solo `Volver` y `Prefactura`. En `PosAppShell.tsx`, aplicar el mismo bloqueo visual de botones de mutación/traslado cuando `isForeignComanderoOrder === true`.
- **Verificación obligatoria post-WP:**
  - `npx tsc --noEmit`
  - `npm run test:unit`
  - `cargo test --manifest-path src-tauri/Cargo.toml`

---

### `WP-05` — Búsqueda Instantánea de Mesa sin Clic, Auto-Scroll y Navegación Bidireccional con Flechas
- **Requerimientos cubiertos:** `[REQ-06]`
- **Dependencias previas:** `WP-04`
- **Archivos a modificar / crear:**
  - `lib/tableGridKeyboardEngine.ts` *(crear — motor puro de búsqueda por número y movimiento 2D entre filtros y grilla, cero imports `next/*`)*
  - `components/comandero/ComanderoTablesScreen.tsx` *(modificar)*
  - `hooks/pos/usePosKeyboardNavigation.ts` *(modificar)*
  - `components/pos/PosAppShell.tsx` *(modificar)*
  - `tests/tableGridKeyboardEngine.test.ts` *(crear)*
- **Fuera de alcance (NO tocar):**
  - Navegación de teclado del catálogo de 3 niveles (`TODAS | MENÚ DEL DÍA | GRUPOS`) en `VENTAS`.
- **Especificación paso a paso:**
  1. **Motor puro `lib/tableGridKeyboardEngine.ts`:**
     - `findMatchingTableIndex(mesas: ReadonlyArray<{ numero: number; nombre?: string }>, queryDigits: string): number`: prioriza coincidencia exacta `m.numero === Number(queryDigits)` y luego prefijo `String(m.numero).startsWith(queryDigits)`.
     - `moveTableScreenFocus(state: { zone: 'FILTERS' | 'TABLES'; filterIdx: number; tableIdx: number }, key: 'ArrowUp' | 'ArrowDown' | 'ArrowLeft' | 'ArrowRight', counts: { filtersCount: number; tablesCount: number; cols: number })`:
       - En `'FILTERS'`: `←/→` cambia filtro activo sin salir de la barra; `↓` baja **en un solo toque** a `zone: 'TABLES', tableIdx: 0` (si `tablesCount > 0`).
       - En `'TABLES'`: `←/→` recorre mesas; `↓` avanza `min(tablesCount - 1, tableIdx + cols)`; `↑` sube `tableIdx - cols` si `tableIdx >= cols`, y si `tableIdx < cols` sube **en un solo toque** a `zone: 'FILTERS'` sin paradas fantasma.
  2. **Implementación en `ComanderoTablesScreen.tsx`:**
     - Añadir input compacto `Mesa #` junto a la barra de filtros (`inputMode="numeric"`, `placeholder="Mesa #"`, **sin `autoFocus`** para no disparar el teclado virtual en Android/móvil táctil).
     - Listener `window.addEventListener('keydown', ...)`:
       - Si el usuario digita `0-9` (sin `Ctrl/Alt/Meta` y sin estar en otro input distinto) o `Backspace` cuando hay búsqueda activa: actualiza `mesaQuery` directamente sin necesidad de hacer clic en el input, cambia `statusFiltro` a `'TODAS'` / `zonaFiltro` a `'Todas'` si la mesa buscada estaba oculta por filtro, posiciona `focusedTableIdx` en la mesa coincidente y ejecuta `mesaRefs.current[idx]?.scrollIntoView({ block: 'center', behavior: 'smooth' })`.
       - Flechas `↑ ↓ ← →` usan `moveTableScreenFocus` (con columnas reales `w >= 768 ? 4 : w >= 640 ? 3 : 2`) y `scrollIntoView({ block: 'nearest', behavior: 'smooth' })`.
       - `Enter` abre la mesa enfocada (propia editable, ajena en solo lectura, o libre creando ticket; si tiene estado manual libre abre el gestor manual).
  3. **Alineación en `PosAppShell.tsx` + `usePosKeyboardNavigation.ts` (pestaña `F2: MESAS`):**
     - Corregir `mesaCols` en `usePosKeyboardNavigation.ts:665` a `w >= 1280 ? 6 : w >= 768 ? 4 : w >= 640 ? 3 : 2` (idéntico al CSS `grid-cols-2 sm:grid-cols-3 md:grid-cols-4 xl:grid-cols-6` de `PosAppShell.tsx:4613`).
     - Eliminar la parada fantasma `'NONE'` al entrar a `MESAS` e integrar la misma captura directa de dígitos `0-9` + input rápido `Mesa #` + `scrollIntoView({ block: 'center', behavior: 'smooth' })` + transición directa filtros <-> mesas.
- **Verificación obligatoria post-WP:**
  - `npx tsc --noEmit`
  - `npm run test:unit`

---

### `WP-06` — Notas por Ítem y Nota General del Ticket Extremo a Extremo (UI -> Backend/LAN -> 58mm -> KDS)
- **Requerimientos cubiertos:** `[REQ-08]`
- **Dependencias previas:** `WP-01`, `WP-04`
- **Archivos a modificar / crear:**
  - `components/pos/types.ts` *(modificar)*
  - `lib/posOptimisticEngine.ts` *(modificar)*
  - `lib/posHardwareBridge.ts` *(modificar)*
  - `app/api/pos/route.ts` *(modificar)*
  - `app/api/pos/comandero-bridge/route.ts` *(modificar)*
  - `src-tauri/src/main.rs` *(modificar)*
  - `components/comandero/ComanderoOrderScreen.tsx` *(modificar)*
  - `components/comandero/ComanderoMobileApp.tsx` *(modificar)*
  - `components/pos/PosAppShell.tsx` *(modificar)*
  - `hooks/pos/usePosOrderMutations.ts` *(modificar)*
  - `components/cocina/KitchenKanbanBoard.tsx` *(modificar)*
  - `tests/orderAndItemNotesTransport.test.ts` *(crear)*
- **Fuera de alcance (NO tocar):**
  - Estructura `__GROUP_META__` ni `formatGroupSelectionsNote` / `extractManualNoteFromComanda` en `lib/posGroupComposerEngine.ts`. No requiere migración SQL porque `pos_ordenes.observaciones` ya existe en BD y viaja en `to_jsonb(o.*)`.
- **Especificación paso a paso:**
  1. **Backend y `LanStore` (`ACTUALIZAR_NOTA_ORDEN` + fix `ACTUALIZAR_NOTA_ITEM`):**
     - Soportar acción `ACTUALIZAR_NOTA_ORDEN` (`{ orden_id, observaciones }`) en `app/api/pos/route.ts`, `app/api/pos/comandero-bridge/route.ts` (con chequeo `isSameOwnerOrAdmin`) y `src-tauri/src/main.rs` (`LanStore::apply_action` + `apply_pending_overlay`), actualizando `pos_ordenes.observaciones` (`NULL` si vacío, truncado seguro a 280 chars).
     - En `PosAppShell.tsx:5626-5646`: hacer que guardar `ACTUALIZAR_NOTA_ITEM` sea **optimista en 0ms** (`updateOptimisticItemQtyOrPrice`) e incluya siempre `orden_id: ordenActiva.id` en el payload para que `LanStore :4545` la aplique offline/LAN, usando `formatGroupSelectionsNote(parsedTarget.selections, notaItemText)` cuando el ítem tenga `__GROUP_META__` para no perder ni duplicar tags.
  2. **Tirilla Térmica 58mm/80mm (`components/pos/types.ts` y `lib/posHardwareBridge.ts`):**
     - Agregar `notaGeneral?: string | null;` a `ThermalTicketData`.
     - En `formatThermalTicket` (`lib/posHardwareBridge.ts:201`), si `ticket.notaGeneral?.trim()`, imprimir bloque envuelto a 32/42 columnas justo antes de la lista de ítems (`NOTA TICKET: <texto>`).
     - Propagar `notaGeneral: orden.observaciones` al construir `ThermalTicketData` en `usePosOrderMutations.ts` (comanda, reenvío, precuenta, factura), `ComanderoMobileApp.tsx` (comanda, precuenta) y `app/api/pos/comandero-bridge/route.ts` (`IMPRIMIR_PRECUENTA`).
  3. **UI Comandera, POS y KDS:**
     - En `ComanderoOrderScreen.tsx`: habilitar botón ágil `"Nota Ticket"` en barra/resumen (deshabilitado si `isForeignOrder`) que abre sheet compacto con chips rápidos (`Empacar aparte`, `Cliente con prisa`, `Celebración`, `Cubiertos extra`) + texto libre -> `onUpdateOrderNote(nota)`; permitir también editar nota en ítems `PENDIENTE` en un toque preservando `__GROUP_META__`.
     - En `PosAppShell.tsx`: añadir botón rápido `"Nota Ticket"` en la barra del ticket activo (`línea ~3668`) reutilizando un modal ligero optimista hacia `ACTUALIZAR_NOTA_ORDEN`, y mostrar badge con `ordenActiva.observaciones` si existe.
     - En `KitchenKanbanBoard.tsx` (`línea ~359`): si `o.observaciones?.trim()`, renderizar un bloque destacado (`bg-sky-100 border-sky-300 text-sky-950`) con `Nota Ticket: {o.observaciones}` encima de los ítems de la tarjeta KDS.
- **Verificación obligatoria post-WP:**
  - `npx tsc --noEmit`
  - `npm run test:unit`
  - `cargo test --manifest-path src-tauri/Cargo.toml`

---

### `WP-07` — Comandas Enviadas (`Cobrado` / `Sin cobrar`), Cambio Instantáneo de Mesera y Depuración UI Comandera
- **Requerimientos cubiertos:** `[REQ-07, REQ-09, REQ-10]`
- **Dependencias previas:** `WP-04`
- **Archivos a modificar / crear:**
  - `app/api/pos/mis-movimientos/route.ts` *(modificar)*
  - `components/comandero/ComanderoMyMovementsModal.tsx` *(modificar)*
  - `components/comandero/ComanderoMobileApp.tsx` *(modificar)*
  - `components/comandero/ComanderoPinScreen.tsx` *(modificar)*
  - `components/comandero/ComanderoTablesScreen.tsx` *(modificar)*
  - `components/pos/PosWaiterPinGate.tsx` *(modificar)*
  - `components/pos/PosAppShell.tsx` *(modificar)*
  - `tests/comanderoMovementsAndWaiterSwitch.test.ts` *(crear)*
- **Fuera de alcance (NO tocar):**
  - Lógica de arqueo de caja, cierre de turno y composición de grupos.
- **Especificación paso a paso:**
  1. **`[REQ-07]` Estado `Sin cobrar` vs `Cobrado` en Mis Comandas (`app/api/pos/mis-movimientos/route.ts` y `ComanderoMyMovementsModal.tsx`):**
     - En `/api/pos/mis-movimientos`: exponer para cada orden `estado_cobro: 'COBRADO' | 'SIN_COBRAR' | 'CANCELADO'` (`COBRADO` si `estado === 'FACTURADA'`, `SIN_COBRAR` si `estado IN ('ABIERTA','PRECUENTA')`), `hora_comanda` (`MIN(comandado_at)` o `created_at`), `totalSinCobrar`, `cantidadSinCobrar` y `cantidadCobrados`. Incluir también órdenes `ABIERTA`/`PRECUENTA` del usuario aunque hayan cruzado medianoche.
     - En `ComanderoMyMovementsModal.tsx`: recibir `localOrdenesFallback?: PosOrden[]` desde `ComanderoMobileApp` / `PosAppShell` para responder al instante en LAN offline si el fetch cloud falla; agregar filtros rápidos **`TODAS`**, **`SIN COBRAR`**, **`COBRADAS`**, KPIs claros (`Total Sin Cobrar` en ámbar y `Total Cobrado` en esmeralda) y badge explícito **`Sin cobrar`** / **`Cobrado`** junto a mesa, hora y total.
  2. **`[REQ-09]` Cambio de mesera en `<16ms` sin pantalla intermedia ni re-hidratación (`ComanderoMobileApp.tsx`, `PosAppShell.tsx`, `PosWaiterPinGate.tsx`, `ComanderoPinScreen.tsx`):**
     - En `ComanderoMobileApp.tsx:1673-1680, 1706-1712` y `PosAppShell.tsx:2606-2609`: hacer que la acción **"Cambiar Mesera"** ejecute únicamente `setActiveOrdenId(null); setActiveWaiter(null); setIsStandby(false);` (en POS: `setActiveWaiter(null); setStandbyMode(false);`), llevando **directamente en 0ms** al selector de usuarios sin pasar por `ElianaBrandStandbyScreen` (dejar `Standby` solo para el timer de inactividad o un botón secundario de bloqueo).
     - Garantizar cero llamadas a `fetchPosState('full')` o `syncFromServer(true)` al cambiar `activeWaiter` (catálogo `productos`, `operarios`, `zonas` y `mesas` permanecen intactos en memoria).
     - En `PosWaiterPinGate.tsx:306-318`: eliminar el doble cálculo concurrente de `hashWaiterPin` (ejecutar una única validación con mutex `verifyingRef` al completar 4 dígitos o pulsar `Enter`).
  3. **`[REQ-10]` Corrección de `"Comandero · $0 Caja"` y numeración consecutiva completa `1..N`:**
     - En `components/pos/PosWaiterPinGate.tsx:172-174`: reemplazar `"Comandero · $0 Caja"` por `"Comandero de Salón · Pedidos"`.
     - En `components/pos/PosWaiterPinGate.tsx:402` y `components/comandero/ComanderoPinScreen.tsx:281`: renderizar siempre el badge consecutivo `{idx + 1}` para **todos** los usuarios (`1` hasta `meserosList.length`, eliminando `idx < 9`).
     - En `PosWaiterPinGate.tsx:146`: soportar selección numérica multi-dígito en teclado físico (buffer de `450ms` para `10`, `11`, `12`... + foco inmediato + `Enter` para abrir PIN).
- **Verificación obligatoria post-WP:**
  - `npx tsc --noEmit`
  - `npm run test:unit`

---

### `WP-08` — Domicilios Ágiles (`$0` Inicial, Sin Distancia Automática, Pago Inmediato vs Contraentrega e Impoconsumo 8%)
- **Requerimientos cubiertos:** `[REQ-11]`
- **Dependencias previas:** `WP-01`, `WP-06`
- **Archivos a modificar / crear:**
  - `supabase/migrations/20261219120000_wp08_domicilio_impoconsumo_8_y_ventas_diarias.sql` *(crear)*
  - `components/pos/PosDomicilioChargeModeModal.tsx` *(crear — cero imports `next/*`)*
  - `components/pos/PosAppShell.tsx` *(modificar)*
  - `hooks/pos/usePosOrderMutations.ts` *(modificar)*
  - `components/pos/PosCashCutView.tsx` *(modificar)*
  - `app/api/pos/route.ts` *(modificar)*
  - `src-tauri/src/main.rs` *(modificar)*
  - `tests/domicilioContraentregaAndTax.test.ts` *(crear)*
- **Fuera de alcance (NO tocar):**
  - `lib/impoconsumoCalculator.ts` (su fórmula ya es la referencia canónica correcta: `costoDomicilio` suma a `brutoGravado8` con prorrateo proporcional de `descuento`), `lib/colombianTaxEngine.ts`. No borrar el archivo `/api/pos/distancia-domicilio/route.ts` para no romper referencias históricas, pero retirarlo completamente del flujo UI.
- **Especificación paso a paso:**
  1. **Paridad fiscal en SQL (`20261219120000_wp08_domicilio_impoconsumo_8_y_ventas_diarias.sql`):**
     - Actualizar `public.rpc_facturar_orden(p_payload JSONB)` (partiendo de la versión de `WP-01`) para calcular `v_impuesto_total` con paridad matemática exacta frente a `lib/impoconsumoCalculator.ts`:
       - Separar `v_bruto_gravado_8` (ítems con tarifa `> 0` + `GREATEST(0, COALESCE(v_ord.costo_domicilio, 0))`) y `v_bruto_excluido_0` (ítems con tarifa `= 0`).
       - Prorratear `v_descuento` proporcionalmente entre `v_bruto_gravado_8` y `v_bruto_excluido_0`.
       - Calcular `v_base_gravada_8 := ROUND(v_neto_gravado_8 / 1.08)` y `v_impuesto_total := GREATEST(0, v_neto_gravado_8 - v_base_gravada_8)`.
       - En `ventas_diarias`, registrar `venta_bruta = ROUND(v_subtotal + COALESCE(v_ord.costo_domicilio, 0))`, `descuento = v_descuento`, `impuesto = ROUND(v_impuesto_total)`, `venta_neta = GREATEST(0, v_venta_sin_prop - ROUND(v_impuesto_total))` y `gran_total = v_venta_sin_prop` (preservando `propina` fuera de `ventas_diarias`).
  2. **Captura manual ágil de Domicilio (`$0` por defecto, platos primero o datos en cualquier momento):**
     - En `PosAppShell.tsx:408`: inicializar `domCostoEnvio` en **`0`** (y resetear siempre a `0` al crear nuevo domicilio).
     - En `PosAppShell.tsx:5873, 5915-5965`: eliminar el subtítulo quemado `"Origen: Av. Pasoancho..."`, el botón `"Calcular Distancia"`, los estados `calcDomLoading`/`domDistanciaInfo` y la llamada a `/api/pos/distancia-domicilio`. Reemplazar el input de `Valor Domicilio ($)` por `CurrencyInput` limpio iniciando en `$0`.
     - Añadir acción rápida **"Crear Ticket Domicilio Ahora (agregar platos primero)"** (y permitir guardar/editar datos parciales o completos en cualquier momento mediante acción `ACTUALIZAR_DATOS_DOMICILIO` en `/api/pos` y `LanStore :4545`), mostrando en la barra del ticket activo de `DOMICILIO` acceso directo para editar Cliente / Teléfono / Dirección / Domiciliario / `Valor Domicilio ($)` con recálculo inmediato de `gran_total` (`recalculateOrderTotals`).
  3. **Flujo "Pago inmediato vs Cobro al regresar domiciliario (Contraentrega)":**
     - Añadir acción `DESPACHAR_DOMICILIO_CONTRAENTREGA` en `app/api/pos/route.ts` y `src-tauri/src/main.rs` (`LanStore::apply_action` + `apply_pending_overlay`):
       - Valida que la orden tenga `cliente_nombre`, `cliente_telefono` y `cliente_direccion` (si faltan, la UI abre primero el editor rápido de datos de envío).
       - Actualiza `pos_ordenes` a `estado = 'PRECUENTA'`, `estado_domicilio = 'EN_DOMICILIO_POR_COBRAR'`, `precuenta_impresa_veces = COALESCE(precuenta_impresa_veces, 0) + 1`, `updated_at = NOW()`.
     - Crear `components/pos/PosDomicilioChargeModeModal.tsx`:
       - Al pulsar **Cobrar (`F12`)** sobre una orden `canal_venta === 'DOMICILIO'`:
         - Si `orden.estado_domicilio === 'EN_DOMICILIO_POR_COBRAR'`, abre **directamente** `PosCheckoutModal` para liquidar el dinero/voucher traído por el domiciliario.
         - Si aún no está en `EN_DOMICILIO_POR_COBRAR`, abre `PosDomicilioChargeModeModal` con dos opciones claras (`1` / `2` o `←` / `→` + `Enter`):
           1. **`Pago inmediato (Ya pagó / Transferencia)`**: abre `PosCheckoutModal` normal -> `FACTURAR_ORDEN` -> imprime `FACTURA DE VENTA POS` -> abre cajón **solo si `pago_efectivo > 0`**.
           2. **`Cobro al regresar domiciliario (Contraentrega)`**: ejecuta `DESPACHAR_DOMICILIO_CONTRAENTREGA` e imprime tirilla `COMPROBANTE DOMICILIO` con subtítulo `*** COBRO CONTRAENTREGA (PENDIENTE EN CAJA) ***`, todos los ítems, datos de envío, `costo_domicilio`, discriminación Impoconsumo 8% y `TOTAL A COBRAR` (redondeado a `$50 COP` informativo para efectivo), **sin registrar pago y sin llamar jamás a `openCashDrawer()`**.
     - Visibilidad para la cajera y protección en Cierre de Caja:
       - En la tira de tickets activos (`PosAppShell.tsx:3582`) y tarjetas de `DOMICILIOS` (`línea 4854`), resaltar las órdenes `EN_DOMICILIO_POR_COBRAR` con badge distintivo **`CONTRAENTREGA · POR COBRAR`** y botón directo **`Liquidar Pago (F12)`** + **`Reimprimir Guía`**.
       - En `PosCashCutView.tsx`: calcular `domiciliosPorCobrar = ordenes.filter(o => o.canal_venta === 'DOMICILIO' && (o.estado === 'ABIERTA' || o.estado === 'PRECUENTA') && o.estado_domicilio === 'EN_DOMICILIO_POR_COBRAR')`. Mostrar banner de advertencia con cantidad y monto total pendiente; exigir confirmación explícita en **Corte X** y bloquear **Corte Z** mientras `domiciliosPorCobrar.length > 0`.
- **Verificación obligatoria post-WP:**
  - `npx tsc --noEmit`
  - `npm run test:unit`
  - `cargo test --manifest-path src-tauri/Cargo.toml`

---

### `WP-09` — Servicio Voluntario (Propina `0%` / `10%` / Manual), Desglose en Tirillas/Arqueo y Smoke Build Multiplataforma
- **Requerimientos cubiertos:** `[REQ-12]` + Verificación Integral de Compilación
- **Dependencias previas:** `WP-08`
- **Archivos a modificar / crear:**
  - `lib/posConfig.ts` *(modificar)*
  - `components/pos/PosCheckoutModal.tsx` *(modificar)*
  - `lib/posHardwareBridge.ts` *(modificar)*
  - `components/pos/PosCashCutView.tsx` *(modificar)*
  - `docs/PROJECT_CONTEXT.md` *(actualizar resumen de capacidades F2 manteniéndolo < 350 líneas)*
  - `tests/servicioVoluntarioPropina.test.ts` *(crear)*
- **Fuera de alcance (NO tocar):**
  - `lib/colombianTaxEngine.ts`, motor de grupos de 3 niveles, inventario Kardex.
- **Especificación paso a paso:**
  1. **Activación y UX rápida de Servicio Voluntario (`lib/posConfig.ts` y `components/pos/PosCheckoutModal.tsx`):**
     - En `lib/posConfig.ts:105-106`: establecer `habilitaPropinas: true` y `porcentajePropinaSugerida: 10` en `DEFAULT_ELIANA_POS_CONFIG` (respetando si un comercio explícitamente lo desactiva en ajustes de terminal, pero migrando configs restaurante sin preferencia explícita o exponiendo toggle claro en ajustes).
     - En `PosCheckoutModal.tsx:1387-1433`: renombrar etiqueta a **`Servicio Voluntario (0% Imp.):`**, destacar botones rápidos **`0%`**, **`10%`** (más `5%` opcional e input manual `CurrencyInput`), calculados estrictamente sobre consumo de productos (`baseCobroActual`, nunca sobre `costo_domicilio`) y redondeados con `roundToColombianCash50`. Mostrar en el resumen inferior del modal líneas explícitas: `Subtotal Consumo`, `Domicilio (si > 0)`, `Servicio Voluntario (0%)` y `Total a Pagar`.
  2. **Desglose explícito en Precuenta, Factura y Cierre X/Z (`lib/posHardwareBridge.ts` y `PosCashCutView.tsx`):**
     - En `formatThermalTicket` (`lib/posHardwareBridge.ts`):
       - Cuando es `PRECUENTA` / `PREFACTURA` en canal `SALON_MESA` y `cfg.habilitaPropinas !== false`: mantener `TOTAL CONSUMO` sin propina forzosa y añadir debajo bloque informativo opcional de 2 líneas: `SERV. VOLUNTARIO SUG. (10%): $X` y `TOTAL CON SERVICIO: $Y` (`0%` impoconsumo).
       - Cuando es `FACTURA` y `ticket.propina > 0`: imprimir `SERVICIO VOLUNTARIO (0%): $X` claramente separado de `BASE CONSUMO 8%` e `IMPOCONSUMO 8%`.
     - En `PosCashCutView.tsx`: mostrar tarjeta/fila explícita **`Servicio Voluntario / Propinas (0% Imp.)`** en el resumen del turno y desglose por mesero (`propinasPorMesero`), dejando claro qué parte ingresó en efectivo (incluida en `efectivoEsperado` de caja porque entró físicamente al cajón) vs datáfono/transferencia, sin inflar `ventas_diarias`.
  3. **Actualización documental ligera:**
     - Actualizar `docs/PROJECT_CONTEXT.md` (< 350 líneas) registrando las nuevas acciones (`ACTUALIZAR_NOTA_ORDEN`, `ACTUALIZAR_DATOS_DOMICILIO`, `DESPACHAR_DOMICILIO_CONTRAENTREGA`) y el estado `EN_DOMICILIO_POR_COBRAR`.
- **Verificación obligatoria post-WP (Suite Completa de Cierre):**
  - `npx tsc --noEmit`
  - `npm run test:unit`
  - `cargo test --manifest-path src-tauri/Cargo.toml`
  - `npx vite build --config vite.desktop.config.ts`
  - `npx vite build --config vite.comandero.config.ts`
  - `npm run build`

---

## 4. Estrategia de Despliegue y Smoke Test Integral

### 4.1 Orden Exacto de Despliegue (Cero Downtime Operativo)
1. **Base de Datos (Supabase PostgreSQL):**
   - Aplicar en orden estricto las migraciones idempotentes:
     1. `20261219100000_wp01_comandas_cobro_y_cola_impresion.sql` (`rpc_pos_enviar_comanda`, `rpc_facturar_orden`, `rpc_reclamar_impresiones_pendientes`).
     2. `20261219120000_wp08_domicilio_impoconsumo_8_y_ventas_diarias.sql` (paridad fiscal 8% de `costo_domicilio` en `rpc_facturar_orden` y `ventas_diarias`).
   - Verificar que ambas funciones sigan con `SECURITY DEFINER` y `SET search_path = public`.
2. **Backend Web y API Cloud (Next.js App Router):**
   - Desplegar build Next.js (`npm run build`) con las rutas actualizadas `/api/pos`, `/api/pos/comandero-bridge` y `/api/pos/mis-movimientos`. (Compatible hacia atrás con APKs y Cajas mientras se actualizan).
3. **Caja Principal y Auxiliares Desktop (Windows / Tauri 2.0):**
   - Compilar `vite.desktop.config.ts` + binario Tauri (`src-tauri`) que incluye las correcciones de `LanStore :4545` (preservación de UUID v4, overlay de tombstones, propiedad `403`, `ACTUALIZAR_NOTA_ORDEN` y `DESPACHAR_DOMICILIO_CONTRAENTREGA`).
   - Actualizar primero **Caja Principal** (nodo maestro `:4545`) y luego Cajas Auxiliares / Comanderos Desktop.
4. **Comanderas Móviles Android (Capacitor APK):**
   - Compilar `npx vite build --config vite.comandero.config.ts` -> sincronizar `npx cap sync android` -> publicar APK y versión en manifiesto para actualización en dispositivos de salón.

### 4.2 Guion de Smoke Test Rápido en Piso de Venta (10 minutos)
1. **Comanda + Cobro sin reimpresión (`REQ-01`, `REQ-02`):** Abrir Mesa 1 en Comandera, agregar 1 Menú del Día (`TODAS | MENÚ DEL DÍA | GRUPOS`) + 1 Gaseosa (`requiere_comanda = false`), pulsar `Enviar Comanda` -> verificar modal de confirmación listando **solo** el Menú con sus tags limpios -> confirmar (sale 1 comanda en cocina). Ir a Caja Principal, pulsar `F12` -> `Enter` -> cobrar en efectivo: **sale únicamente la factura en caja y 0 comandas repetidas en cocina**.
2. **Eliminación sin rebote (`REQ-03`):** En POS y en Comandera, agregar 3 productos rápidos y borrar 2 seguidos mientras corre el polling: **desaparecen al instante y nunca reaparecen**.
3. **Propiedad, filtros y teclado en mesas (`REQ-04`, `REQ-05`, `REQ-06`):** En Comandera autenticada como Mesera A, digitar `12` en teclado físico sin hacer clic -> auto-scroll a Mesa 12 -> `Enter` para abrir. Cambiar a Mesera B (`REQ-09`: cambio instantáneo `<50ms`, sin `"$0 Caja"` y numeración `1..N` completa `REQ-10`): verificar filtro `ASIGNADAS A MÍ`, pestaña `Mis Tickets` vacía para Mesera B, y al tocar Mesa 12 de Mesera A confirmar **Modo Solo Lectura** (controles bloqueados + rechazo `403`).
4. **Notas y estado de comandas (`REQ-07`, `REQ-08`):** En Mesa propia agregar nota por ítem (`"Término 3/4"`) sobre un grupo sin duplicar tags y nota general (`"Empacar postre aparte"`): verificar ambas en tirilla 58mm y tarjeta KDS. Abrir `Mis Ventas` en comandera: verificar `Sin cobrar` antes del pago y cambio a `Cobrado` tras facturar en Caja.
5. **Domicilio Contraentrega + Propina (`REQ-11`, `REQ-12`):** Crear domicilio en 1 clic (`costo_domicilio = $0`), agregar platos, asignar dirección y envío `$4.000`, pulsar `F12` -> elegir **`Cobro al regresar domiciliario`**: verificar que imprime comprobante contraentrega, **no abre el cajón RJ11**, aparece alerta en `Corte de Caja` y queda con badge `POR COBRAR`. Luego pulsar `F12` -> liquidar con Datáfono (cajón sigue cerrado) o Efectivo (abre cajón). Finalmente cobrar una mesa con **Servicio Voluntario `10%`**: verificar `0%` impoconsumo en tirilla, exclusión de `ventas_diarias` y aparición en arqueo por mesero.

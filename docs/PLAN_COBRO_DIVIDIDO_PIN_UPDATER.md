# PLAN MAESTRO FORENSE — COBRO DIVIDIDO INDEPENDIENTE (`F12`), LOGIN SOLO-PIN EN COMANDERAS Y BOTÓN `ACTUALIZAR` DESDE EL INICIO

> **Fecha de auditoría:** 2026-12-24
> **Estado:** Auditoría forense completada (`0` archivos de código modificados). Listo para ejecución atómica por **Gemini Helium Medium**.
> **Invariante SQL:** **0 migraciones SQL requeridas** (resuelto 100% sobre el esquema vigente `pos_ordenes`, `pos_orden_items`, `pos_orden_pagos`, `libro_caja_usuarios`, `pos_mesas` y `LanStore :4545`).

---

## PARTE 1 — DIAGNÓSTICO FORENSE EXACTO (`archivo:línea`)

### 1.1 Frente 1 — Modal `F12`, Limpieza de Propina/Descuento y Facturación Dividida

1. **Controles de Propina (`Servicio Voluntario (0% Imp.)`) y `Descuento Global ($)` aún activos en `F12`:**
   - `components/pos/PosCheckoutModal.tsx:216, 587, 1349, 1382, 1388-1420, 1446`: zona de foco por teclado `'RIGHT_PROPINA'` intercepta navegación entre lista de ítems y métodos de pago.
   - `components/pos/PosCheckoutModal.tsx:272-278`: estados locales `propinaValor` y `descuentoValor` (restaurados también desde `checkoutDraft` en `lines 345-346` y enviados en `handleTriggerCreateClient` `lines 409-410`).
   - `components/pos/PosCheckoutModal.tsx:2008-2056`: bloque UI completo de `Servicio Voluntario (0% Imp.)` con botones `[0%, 5%, 10%]`, `CurrencyInput` manual y acumulado `propinaParcialAcumulada`.
   - `components/pos/PosCheckoutModal.tsx:2075-2080`: fila `Servicio Voluntario (0%):` dentro del cuadro de resumen de cobro.
   - `components/pos/PosCheckoutModal.tsx:2089-2099`: fila `Descuento Global ($):` con `CurrencyInput`.
   - **Dependencia de tests detectada:** `tests/servicioVoluntarioPropina.test.ts:10` importa `calcularServicioVoluntario` desde `@/components/pos/PosCheckoutModal` (`PosCheckoutModal.tsx:209`). **Regla:** conservar exportada la función pura `calcularServicioVoluntario` aunque se retire toda la UI de propina/descuento del modal `F12`.
   - **Compatibilidad Backend / SQL / Rust:** `app/api/pos/route.ts:3025-3039`, `supabase/migrations/20261221030000_f4_strict_credit_client_rpc.sql:25-26, 140-154` (`rpc_facturar_orden`) y `src-tauri/src/main.rs:8748-8750` aceptan `propina: 0` y `descuento: 0` con `GREATEST(0, COALESCE(..., 0))` sin romper cálculo DIAN `8%`/`0%` ni `costo_domicilio`.

2. **Icono `+` sobrante en `+ Cobro Parcial` y Bug de Resumen `307.000` vs `118.000`:**
   - `components/pos/PosCheckoutModal.tsx:2723` y `2736`: el botón principal renderiza `{!isAbonoMode && esSeleccionParcial ? <Plus className="w-4 h-4" /> : <Check className="w-4 h-4" />}` seguido de `` `Cobro Parcial (${formatMoney(montoACobrarAhora)})` ``, lo que visualmente produce **`+ Cobro Parcial ($118.000)`**.
   - `components/pos/PosCheckoutModal.tsx:2059-2086`: el cuadro de resumen inferior (`Subtotal Consumo:` / `Domicilio:` / `Total a Pagar:`) usa `ordenActiva.subtotal_bruto` (`line 2064`) y `totalFinalCobro` (`line 2083`) de **toda la mesa (`$307.000`)** incluso cuando `esSeleccionParcial === true`, ignorando `sumaSeleccionados` (`$118.000`) y `montoACobrarAhora` (`$118.000`).

3. **Por qué el `Pago Parcial / Dividir` actual NO cumple facturación independiente:**
   - `components/pos/PosCheckoutModal.tsx:761-911` (`handleCobroParcialSeleccion`) + `components/pos/PosAppShell.tsx:8323-8347` + `app/api/pos/route.ts:2829-2905` + `src-tauri/src/main.rs:8269-8308`:
     - `REGISTRAR_PAGO_PARCIAL` solo inserta una fila preliminar en `pos_orden_pagos` asociada a la misma `pos_ordenes` abierta (`ABIERTA`/`PRECUENTA`).
     - **No emite consecutivo fiscal/operativo** (`POS-...` / `OFF-...`), **no imprime tirilla térmica ni archiva PDF** en `Comprobantes_de_Pago/`, y **no aparece** en `F5 Historial de Ventas` (`components/pos/PosSalesHistoryView.tsx:180-217`, que solo lista `ordenesFacturadas` con `estado === 'FACTURADA'`).
     - Permite eliminar abonos ya cobrados mediante un botón `<Trash2>` sin PIN ni auditoría (`PosCheckoutModal.tsx:2139-2145`).
     - No permite dividir líneas con `cantidad > 1` (ej. `2x CALLO SUDADO`): `PosCheckoutModal.tsx:1922-1943` solo ofrece un checkbox booleano por `item.id` completo.
     - Al cobrar el saldo final (`handleFinalConfirm` en `PosCheckoutModal.tsx:1005-1102` → `executeConfirmarCobro` en `hooks/pos/usePosOrderMutations.ts:2765-2960`), ejecuta un único `FACTURAR_ORDEN` por el **total acumulado de toda la mesa (`$307.000`)**, imprimiendo una sola factura gigante con todos los ítems y forzando `metodo_pago = 'MIXTO'`.
   - **Brecha contable inter-turno detectada en el modelo actual:**
     - `rpc_calcular_cierre_caja` (`supabase/migrations/20261220170000_cartera_abonos_por_ticket_y_arqueo_multimetodo.sql:57-65`) suma `pos_orden_pagos` filtrando por `sesion_caja_id`, **mientras que** `GET /api/pos` (`app/api/pos/route.ts:881-1010`), `lib/posCashCloseCore.ts:436-515` (`evaluateDailyZGeneralStatus`) y `src-tauri/src/main.rs:4831-4876, 5372-5428, 5638-5680` (`compute_shift_totals_on_root` / `recompute_consolidado_and_flujo_on_root`) suman únicamente `pos_ordenes` con `estado === 'FACTURADA'`. Si una mesa recibe un abono parcial en el Turno 1 y sigue abierta cuando el Turno 1 hace Corte X, el modelo viejo de `REGISTRAR_PAGO_PARCIAL` desalinea el esperado de SQL vs UI/LAN.
   - **Dos trampas críticas detectadas al auditar facturación de sub-órdenes:**
     - **Trampa A (`pos_mesas` liberada prematuramente):** `rpc_facturar_orden` (`supabase/migrations/20261221030000_f4_strict_credit_client_rpc.sql:355-356`) ejecuta `UPDATE public.pos_mesas SET estado = 'LIBRE', orden_activa_id = NULL ... WHERE orden_activa_id = v_orden_id OR (v_ord.canal_venta = 'SALON_MESA' AND v_ord.mesa_numero IS NOT NULL AND numero = v_ord.mesa_numero)`. Igualmente, `src-tauri/src/main.rs:8895-8900` libera la mesa si `num == mesa_to_free`. Si una sub-orden parcial se pasa a `rpc_facturar_orden` con `mesa_numero = 5`, **liberaría por accidente la Mesa 5 aunque el ticket padre siga abierto**.
     - **Trampa B (Duplicado fantasma en KDS Cocina):** `components/cocina/KitchenKanbanBoard.tsx:120-137` solo ignora `o.estado === 'ANULADA'` y muestra cualquier orden cuyos ítems tengan `estado_comanda === 'COMANDADO'` y `estado_cocina` distinto de `'ENTREGADO'`. Toda sub-orden facturada debe sellarse con `estado_cocina = 'ENTREGADO'` e ítems en `estado_comanda = 'ENTREGADO'`.

---

### 1.2 Frente 2 — Login de Comanderas Solo con PIN de 4 Dígitos y Unicidad

1. **Grillas de usuarios actualmente expuestas:**
   - **Comandera Android / Móvil (`components/comandero/ComanderoPinScreen.tsx`):**
     - `lines 50-51, 88-96, 98-144`: estado `selectedWaiter` y navegación con flechas sobre tarjetas de meseros.
     - `lines 230-370`: cuando `selectedWaiter === null`, renderiza `"Selecciona tu Usuario"` y la grilla `grid-cols-2 sm:grid-cols-3` con todos los nombres (`m.nombre_cajero`) e indicador `"PIN requerido"` / `"Acceso directo"`.
     - `components/comandero/ComanderoMobileApp.tsx:167-177`: al arrancar, `SAVED_WAITER_KEY` (`eliana_apk_saved_waiter_v1`) auto-selecciona al último mesero en `localStorage` **saltándose el PIN**.
   - **Comandera PC / Web (`components/pos/PosWaiterPinGate.tsx`, montado en `components/pos/PosAppShell.tsx:4883` y `pos-desktop/main.tsx:669, 850`):**
     - `lines 68, 108-117, 150-217`: estado `pendingWaiter`, atajos numéricos `1..N` sobre tarjetas y bypass sin PIN si `!op.pin_hash` (`line 110`).
     - `lines 329-485`: cuando `pendingWaiter === null`, renderiza `"Selecciona tu usuario para tomar pedidos y comandar"` con la grilla `grid-cols-2 sm:grid-cols-4` de nombres y cargos.
     - `line 369`: el teclado numérico táctil tiene `sm:hidden`, ocultándolo en monitores táctiles de Comandera PC (`>= 640px`).

2. **Auditoría de las 3 capas de autenticación por PIN:**
   - **Capa 1 — Online (`app/api/pos/route.ts` y `app/api/pos/comandero-bridge/route.ts`):**
     - `app/api/pos/route.ts:499-541` y `app/api/pos/comandero-bridge/route.ts:246-287`: `GET` construye `operarios` calculando `pin_hash = hashWaiterPin(String(op.id), rawPin)` (`SHA-256("pospin:" + op.id + ":" + rawPin)`) a partir de `rawPin = String(op.pos_pin || op.password_pin || '').trim()`.
     - Usuarios virtuales de servidor `srv:*` (`route.ts:547-565`, `comandero-bridge/route.ts:288-308`) se emiten con `has_pin: false` y sin `pin_hash`.
     - **Faltante Online:** No existe acción `VERIFY_COMANDERO_PIN_LOGIN` en `POST /api/pos` ni en `POST /api/pos/comandero-bridge` para resolver un PIN de 4 dígitos directamente contra Supabase cuando el caché local aún no terminó de hidratar `scope=full`.
   - **Capa 2 — LAN `:4545` (`src-tauri/src/main.rs`):**
     - `src-tauri/src/main.rs:10140-10168` y `11440-11528`: existe `POST /lan/verify-admin` (`verify_admin_against_operarios`), pero **no existe** `POST /lan/verify-waiter-pin` para autenticar operarios de comandera por PIN único de 4 dígitos contra el snapshot de `LanStore` en RAM/SQLite.
   - **Capa 3 — Offline Local (`localStorage` / SHA-256):**
     - `lib/posMultiTerminal.ts:328-330`: `hashWaiterPin(userId, pin)` usa sal por `op.id` (`pospin:${userId}:${pin}`). Iterar los ~5–40 `operarios` locales toma `< 0.5 ms` sin exponer jamás el PIN en texto plano.
     - **Brecha Offline Android APK:** `components/comandero/ComanderoMobileApp.tsx:136-142, 270-310` guarda `operarios` solo en `useState` (memoria RAM); si la tablet/celular se reinicia mientras el local está en contingencia o antes del primer `lite=0`, `state.operarios` arranca vacío `[]` porque `lib/comanderoLanClient.ts` no persiste el último directorio `operarios` en `localStorage`.
     - **Discrepancia de sal en Desktop `OFFLINE_USERS_KEY`:** `app/api/auth/login/route.ts:208` y `lib/posApiClient.ts:363` guardan `pinHash = SHA256("pin:" + username + ":" + pinRaw)` (sin `id`), mientras `operarios` usa `pospin:${id}:${pin}`.

3. **Falta total de validación de unicidad de PIN en `/admin-pos` → `USUARIOS`:**
   - `components/admin-pos/AdminUsuariosPersonalPanel.tsx:108, 172`: al abrir `+ Nuevo Usuario`, prellena por defecto `passwordAccess = '1234'`, lo que copia `'1234'` en `pos_pin` vía `resolveOperarioCredentialsPayload` (`lib/posAdminUsersClientsHelpers.ts:81-83`).
   - `app/api/operarios/route.ts:86-156` (`POST`) y `158-254` (`PUT`): **no verifican** si otro usuario activo en `libro_caja_usuarios` ya posee el mismo PIN efectivo de 4 dígitos (`COALESCE(NULLIF(BTRIM(pos_pin), ''), NULLIF(BTRIM(password_pin), ''))`), provocando colisiones silenciosas al identificar usuario solo por PIN.

---

### 1.3 Frente 3 — Botón `Actualizar` Ausente al Abrir Cajas y Comanderas

1. **Causa Raíz 1 — Condición inconsistente `binaryUpdateAvailable` vs `hubState.hasAppUpdate`:**
   - `pos-desktop/main.tsx:672` (Comandera PC) y `pos-desktop/main.tsx:766` (Login de Caja Principal / Auxiliar en `ElianaLoginSurface`) evalúan únicamente `binaryUpdateAvailable`, ignorando `hubState.hasAppUpdate` (`/api/pos/version`), mientras `pos-desktop/main.tsx:734` (Caja ya logueada) y `components/pos/ElianaDesktopHub.tsx:167` sí evalúan `binaryUpdateAvailable || hubState.hasAppUpdate`.

2. **Causa Raíz 2 — Arranque directo en `PosOpenShiftGate` con sesión cacheada de 14 días (Cajas Principal y Auxiliar):**
   - `pos-desktop/main.tsx:226-235` + `lib/posApiClient.ts:183-195`: al abrir el `.exe`, si existe sesión previa válida (vigencia 14 días) y el usuario es Cajero (`!canUserAccessHub(cached)`) o `startupScreen === 'POS_VENTAS'`, el aplicativo **salta `ElianaLoginSurface` y `ElianaDesktopHub`** y monta directamente `PosAppShell`.
   - `components/pos/PosAppShell.tsx:5028-5068` (bloqueo `"TURNO ACTIVO DE OTRO USUARIO"`), `5133-5196` (`readOnlyDailyCloseView`) y `5199-5350` (`<PosOpenShiftGate />` en `components/pos/PosShiftGateModal.tsx:54-198`): hacen `return` temprano **antes** de la barra superior del POS (`line 5788`) y **no reciben ni renderizan** `hasPendingUpdate` / `onInstallAndRestart`. Por eso el cajero **jamás ve el botón `Actualizar` al abrir la aplicación** hasta después de abrir turno.

3. **Causa Raíz 3 — Pantallas iniciales sin slot de actualización (`Wizard`, `Standby`, `LanSetup`) y errores silenciados:**
   - `pos-desktop/main.tsx:658` (`PosFirstTimeTerminalWizard`) y `751` (`ElianaBrandStandbyScreen`), `PosAppShell.tsx:4872` (`ElianaBrandStandbyScreen`) y `ComanderoMobileApp.tsx:2399, 2451` (`ComanderoLanSetupScreen` y `ElianaBrandStandbyScreen`) no muestran el botón `Actualizar`.
   - `pos-desktop/main.tsx:95, 405-409`: `updateError` solo se pasa a `ElianaDesktopHub` (`line 695`), quedando invisible si el clic a `Actualizar` falla desde Login, Apertura de Turno o Comandera PC.
   - `pos-desktop/main.tsx:237, 286-293`: `getDesktopAppVersion()` corre sin `await` en paralelo con `checkUpdates()`, y si el chequeo inicial falla porque el Wi-Fi de Windows tarda 3 segundos al encender el equipo, **no reintenta hasta pasados 30 minutos** (`30 * 60 * 1000`).

4. **Causa Raíz 4 — Ocultamiento por breakpoint `< lg` (`1024px`) y etiqueta incompleta en Android:**
   - `components/pos/PosAppShell.tsx:5595-5640` vs `5714, 5788`: el botón `Actualizar vX.Y.Z` solo existe dentro del contenedor `hidden lg:flex`; en pantallas táctiles o con escala UI `115%–135%` donde el viewport efectivo baja de `1024px`, desaparece por completo.
   - `components/comandero/ComanderoPinScreen.tsx:180-189`: el botón solo muestra el ícono y `v{updateAvailableVersion}` sin la palabra **`Actualizar`**.

---

## PARTE 2 — CONTRATOS TÉCNICOS Y DECISIONES DE ARQUITECTURA

### 2.1 Contrato de Split-Billing con Comprobante Independiente y **0 Migraciones SQL**

Se adopta el **Modelo de Sub-Orden Facturada Atómica (`FACTURAR_SUBCUENTA_ORDEN`)** sobre las tablas existentes (`pos_ordenes`, `pos_orden_items`, `pos_orden_pagos`, `ventas_detalle`, `ventas_diarias`, `pos_creditos_movimientos`, `pos_inventario_movimientos`):

1. **Regla Cardinal (Ticket Padre vs Sub-Factura Independiente):**
   - Mientras quede **al menos 1 unidad pendiente por cobrar** en la mesa/ticket (`esCobroParcialReal === true`):
     - La orden original de la mesa (`O_parent`, ej. `Mesa 5`) **permanece en `estado = 'ABIERTA'` (o `'PRECUENTA'`)** y `pos_mesas.orden_activa_id` **sigue apuntando a `O_parent.id`**.
     - Las unidades seleccionadas en este cobro se desprenden atómicamente hacia una **nueva fila `pos_ordenes` independiente (`O_child`, UUID v4 `sub_orden_id` generado por el cliente)** que nace y se factura inmediatamente en **`estado = 'FACTURADA'`** con:
       - Su propio `consecutivo` oficial (`POS-YYMMDD-XXXXX` en nube vía `pos_ordenes_consecutivo_seq`; `OFF-{CAJA}-{YYMMDD}-{SEQ}` en `LanStore :4545` con `[REF-OFFLINE: ...]` al sincronizar).
       - Sus propios `pos_orden_items` (únicamente los ítems y cantidades exactas pagadas en ese cobro, sellados en `estado_comanda = 'ENTREGADO'`, y `O_child.estado_cocina = 'ENTREGADO'` para jamás duplicar tarjetas en `KitchenKanbanBoard`).
       - Su propio registro en `pos_orden_pagos`, su propia discriminación DIAN (`8%` / `0%`, `propina = 0`, `descuento = 0`), su propio descuento de Kardex, su propio cargo en `pos_creditos_movimientos` (si ese cliente pagó a `CREDITO` o `MIXTO` con pata crédito validando cliente registrado `WP-F4-06`), su propia **tirilla térmica / PDF en `Comprobantes_de_Pago/`**, y aparición inmediata como factura individual en **`F5 Historial de Ventas` (`PosSalesHistoryView.tsx`)** para reimpresión o devolución.
       - Trazabilidad inmutable: `O_child` conserva `canal_venta`, `mesa_numero`, `mesas_unidas`, `mesero_nombre`, `comandera_origen_id`, `comandera_origen_nombre` y `creado_por_usuario` de `O_parent`, y estampa en `O_child.observaciones` la etiqueta `[SPLIT-PARENT:<O_parent.id>]` (ocultada en notas de cocina/tirilla mediante `sanitizeOrderGeneralNote`).
   - Cuando el cajero selecciona el **100% de las unidades pendientes restantes** (`isFullRemainingSettlement === true`):
     - Se ejecuta `FACTURAR_ORDEN` directamente sobre `O_parent` (que ya contiene **únicamente** los ítems restantes no facturados previamente + `costo_domicilio` si aplica).
     - `O_parent` pasa a `estado = 'FACTURADA'`, emite su propio comprobante independiente solo por esos últimos ítems, y **recién en ese instante libera `pos_mesas` (`estado = 'LIBRE'`, `orden_activa_id = NULL`)**.

2. **Casos Borde Cerrados por Diseño:**
   - **a) Ítems con `cantidad > 1` (ej. `2x CALLO SUDADO` a `$35.000` c/u = `$70.000`):**
     - En `PosCheckoutModal`, toda fila pendiente con `Number.isInteger(it.cantidad) && it.cantidad > 1` habilita al marcarse un control compacto por unidad `[-] k / N [+]` (`1 <= k <= N`, por defecto `N` al marcar).
     - Si `k < N` (ej. `1 de 2`): `O_parent` actualiza la línea original in-place a `cantidad = N - k` (`1x`, `subtotal = 35.000`) y `O_child` recibe un nuevo `pos_orden_items` (`id = new_item_id` UUID v4) con `cantidad = k` (`1x`, `subtotal = 35.000`). Si `k === N`, la fila `pos_orden_items` se reasigna limpia a `O_child` (`orden_id = sub_orden_id`).
     - Líneas pesadas/fraccionarias (`!Number.isInteger(cantidad)`, ej. `0.45 kg`) o hermanos acoplados de un mismo plato compuesto / Menú del Día (`group_instance_id` / `menuGroupId`) se mueven como bloque atómico indivisible para no dejar sopas/principios de `$0` huérfanos.
   - **b) Ítems ya facturados bloqueados en `F12`:**
     - `PosCheckoutModal` recibe `subcuentasFacturadas` (todas las órdenes `FACTURADA` cuyo `[SPLIT-PARENT:<id>]` coincide con `ordenActiva.id`). Sus ítems se listan debajo/junto a los pendientes con `checkbox` en `checked={true} disabled={true}`, fondo esmeralda suave y badge `Facturado · POS-... (METODO)`, sin botón `<Trash2>` de borrado informal (cualquier reverso posterior se hace por flujo auditado en `F5 Ventas`).
     - Tras un cobro parcial exitoso, `O_parent` sigue abierta y el modal puede continuar cobrando al siguiente comensal de inmediato (o cerrarse con `Esc` dejando la mesa abierta con su nuevo saldo pendiente exacto).
   - **c) Integridad contable `X` / `Z` / `Z General` + Nuevos pedidos posteriores:**
     - **Cero doble conteo:** `O_parent` **jamás** acumula filas en `pos_orden_pagos` mientras está abierta (`REGISTRAR_PAGO_PARCIAL` deja de usarse en `F12`). Cada peso cobrado vive exactamente en **una y solo una** orden `FACTURADA` (`O_child_1`, `O_child_2`, ..., `O_parent_final`).
     - Por tanto: `SUM(O_child_i.gran_total) + O_parent_final.gran_total === Consumo Total Mesa`, cuadrando al centavo en `rpc_calcular_cierre_caja`, `GET /api/pos`, `lib/posCashCloseCore.ts`, `lib/posSalesReportEngine.ts` y `LanStore :4545` — incluso si el Cobro 1 ocurrió en `Caja Auxiliar (Turno 1)` y el Cobro 2 en `Caja Principal (Turno 2)` o si un mesero agrega cervezas adicionales a `O_parent` después del primer cobro parcial.
   - **d) Blindaje anti-liberación de mesa en PostgreSQL sin migración SQL:**
     - En `app/api/pos/route.ts` (`FACTURAR_SUBCUENTA_ORDEN`), `O_child` se crea inicialmente vía `rpc_abrir_o_agregar_orden` con `mesa_numero: null` (obteniendo consecutivo real de `pos_ordenes_consecutivo_seq` sin tocar `pos_mesas`), luego se mueven/desdoblan los ítems, se recalcula `O_parent`, se invoca `rpc_facturar_orden` sobre `O_child` (como `O_child.mesa_numero` es `NULL`, la cláusula `PosMesas` de `rpc_facturar_orden` no libera la mesa activa), e inmediatamente se ejecuta `UPDATE pos_ordenes SET mesa_numero = parent.mesa_numero, mesas_unidas = parent.mesas_unidas, ... WHERE id = sub_orden_id`.

---

### 2.2 Contrato de Login de Comanderas Solo por PIN Único de 4 Dígitos

1. **Regla de PIN Efectivo y Unicidad Estricta (`/admin-pos` → `USUARIOS`):**
   - El **PIN POS efectivo** de un operario es `rawPin = String(row.pos_pin || row.password_pin || '').trim()`.
   - Para todo usuario con acceso a Comanderas (`acceso_comandas === true` o `acceso_admin_total === true`, excluyendo `es_domiciliario === true`), si se configura PIN para comandera debe ser numérico exacto de **4 dígitos (`^\d{4}$`)** y **único entre todos los usuarios activos** de `libro_caja_usuarios`.
   - `POST /api/operarios` y `PUT /api/operarios` validarán unicidad antes de guardar, respondiendo `409 { success: false, code: 'DUPLICATE_POS_PIN', error: 'El PIN de 4 dígitos ya está asignado a <NOMBRE>. Elige un PIN único.' }`.
   - `AdminUsuariosPersonalPanel.tsx` elimina el valor quemado `'1234'` al crear usuario (sugiriendo o exigiendo un PIN de 4 dígitos libre) y muestra alerta clara si existen colisiones heredadas.

2. **Resolución Automática de Identidad por PIN en las 3 Capas (`lib/posPinAuthEngine.ts`):**
   - **Fast-path determinístico (<1 ms, Offline / Memoria + `localStorage`):**
     - Evalúa `hashWaiterPin(op.id, pin4)` contra todos los `operarios` elegibles (`(op.acceso_comandas || op.acceso_admin_total) && !op.es_domiciliario`).
     - Si `matches.length === 1` → autentica instantáneamente a ese `OperarioPos`.
     - Si `matches.length > 1` (colisión heredada aún no corregida en BD) → retorna `AMBIGUOUS_PIN` (`"PIN duplicado entre varios usuarios. Pide al Administrador asignar un PIN único en Administración POS."`), **prohibiendo** iniciar sesión en el usuario equivocado.
     - Si `matches.length === 0`, verifica si coincide con un operario sin permisos de comandera (`INSUFFICIENT_PERMISSIONS`) o si el directorio local está vacío (`EMPTY_DIRECTORY`).
   - **Respaldo LAN `:4545` (`POST /lan/verify-waiter-pin`) y Online (`POST /api/pos` / `POST /api/pos/comandero-bridge` con `action: 'VERIFY_COMANDERO_PIN_LOGIN'`):**
     - Cuando el directorio local aún está vacío en arranque en frío (o cuando un PIN recién editado en `/admin-pos` falla localmente y hay red), consulta LAN `:4545` → Cloud, hidrata el operario autenticado y actualiza el caché local (`eliana_comandero_operarios_cache_v1` en Android / snapshot POS en PC).
   - **Cero auto-login sin PIN al abrir:** En `ComanderoMobileApp.tsx` se retira la auto-hidratación silenciosa de `SAVED_WAITER_KEY` al abrir la app para garantizar que toda jornada/apertura en comandera inicie en la pantalla limpia de PIN de 4 dígitos.

---

### 2.3 Contrato de Punto de Montaje Global del Botón `Actualizar`

1. **Estado Unificado y Sondeo Temprano Resiliente (`pos-desktop/main.tsx` + `ComanderoMobileApp.tsx`):**
   - En `DesktopAuthGate` (`pos-desktop/main.tsx`):
     - `bootstrap` resuelve primero `const realVer = await getDesktopAppVersion()` antes de disparar `checkUpdates(realVer)`.
     - Condición única global en **todas** las ramas: `const hasAnyDesktopUpdate = binaryUpdateAvailable || hubState.hasAppUpdate;` y `const effectiveTargetVersion = binaryUpdateVersion || hubState.targetVersion;`.
     - Si el primer `checkUpdates()` ocurre sin red lista al encender Windows, programa reintentos cortos automáticos a los `6s` y `20s`, además de escuchar `window.addEventListener('online', ...)` y el intervalo regular de `30 min`.
   - Componente UI puro reutilizable `components/pos/PosGlobalUpdateBanner.tsx` (cero `next/*`):
     - Renderiza el botón compacto de alto contraste **`Actualizar v{version}`** (con estados `Descargando X%...` / `Instalando...` y tooltip/alerta inline si `updateError` existe).
     - Se monta desde el segundo `0` post-splash en **todas** las superficies de entrada y operación:
       1. `PosFirstTimeTerminalWizard` (barra superior junto a Minimizar/Cerrar).
       2. `ElianaBrandStandbyScreen` (píldora superior con `onPointerDown` / `onClick` con `e.stopPropagation()` para actualizar en 1 clic sin solo despertar la pantalla).
       3. `ElianaLoginSurface` (`topLeftSlot` en Login de Caja Principal y Caja Auxiliar, más banner compacto si `updateError`).
       4. `PosOpenShiftGate` y pantalla `"TURNO ACTIVO DE OTRO USUARIO"` (`PosShiftGateModal.tsx` / `PosAppShell.tsx` pre-turno en Cajas).
       5. `PosWaiterPinGate` (pantalla PIN inicial de Comandera PC).
       6. `PosAppShell` barra superior activa **tanto en `>= lg` como en `< lg`** (eliminando el punto ciego de monitores táctiles / zoom alto).
       7. Android APK (`ComanderoLanSetupScreen`, `ElianaBrandStandbyScreen`, `ComanderoPinScreen` y `ComanderoTablesScreen`) con texto explícito **`Actualizar v{version}`**.

---

## PARTE 3 — PLAN ATÓMICO DE EJECUCIÓN (PAQUETES PARA GEMINI HELIUM MEDIUM)

### `WP-SPLIT-01` — Motor Puro de Split-Billing + Limpieza y Desdoble en Modal `F12`

- **Objetivo:** Crear el motor matemático puro de cobro dividido por ítem/unidad (`0` propina, `0` descuento, acople de grupos compuestos y trazabilidad `[SPLIT-PARENT:<id>]`) y limpiar/actualizar `PosCheckoutModal.tsx` retirando Propina/Descuento, quitando el `+` de `Cobro Parcial`, corrigiendo el resumen `Subtotal Consumo / Total a Pagar` al monto seleccionado y habilitando división `k de N` en líneas con `cantidad > 1`.
- **Archivos exactos a tocar:**
  - `[NUEVO]` `lib/posSplitBillingEngine.ts`
  - `[MODIFICAR]` `components/pos/PosCheckoutModal.tsx`
  - `[MODIFICAR]` `lib/posOptimisticEngine.ts` (extender `sanitizeOrderGeneralNote` para ocultar tags `[SPLIT-PARENT:...]` al mostrar notas humanas)
  - `[NUEVO]` `tests/posSplitBillingEngine.test.ts`
- **Cambios precisos por archivo:**
  1. `lib/posSplitBillingEngine.ts` (cero imports React / `next/*`):
     - `SPLIT_PARENT_TAG_REGEX = /\[SPLIT-PARENT:([0-9a-fA-F-]{8,64})\]/i`: helpers `buildSplitChildObservaciones(parentOrdenId, rawNota?)`, `extractSplitParentOrderId(observaciones?)`, `stripSplitParentTag(observaciones?)`.
     - `SplitItemSelection { item_id: string; cantidad: number; new_item_id?: string }`.
     - `computeSplitSelectionSummary(itemsPendientes, selectionsMap, costoDomicilioOrden)`:
       - Si las cantidades seleccionadas cubren el `100%` de todas las unidades pendientes (`isFullRemainingSettlement === true`), incluye `costoDomicilioOrden` y marca liquidación final.
       - Si es selección parcial (`isPartialSplit === true`), `subtotalSeleccionado = SUM(ROUND((it.subtotal / it.cantidad) * k))` (exacto al peso sin deriva por redondeo: para `k < N`, `subChild = Math.round((it.subtotal * k) / N)` y `subRemaining = it.subtotal - subChild`), `costoDomicilioAplicado = 0`, `totalACobrar = roundToColombianCash50(subtotalSeleccionado).rounded`.
     - `coupleCompoundGroupSelections`: si un ítem pertenece a un `group_instance_id` o `menuGroupId` en `componentes_compuesto`, acopla automáticamente sus componentes hermanos de la misma instancia.
     - `buildLockedInvoicedItemsFromSubcuentas(subcuentasFacturadas)`: proyecta los ítems de sub-órdenes `FACTURADA` hijas en filas bloqueadas `{ key, nombre_producto, cantidad, subtotal, tarifa_impuesto, consecutivo, metodo_pago }`.
     - `applyLocalSplitToParentAndCreateChild(...)`: función pura determinística para actualización optimista en frontend.
  2. `components/pos/PosCheckoutModal.tsx`:
     - Conservar `export function calcularServicioVoluntario` (`line 209`) por compatibilidad con `tests/servicioVoluntarioPropina.test.ts`, pero fijar `propina = 0` y `descuento = 0` en todos los cobros de `F12`.
     - Eliminar `'RIGHT_PROPINA'` de `FocusZone` y de los handlers de teclado (`lines 216, 587, 1349, 1382, 1388-1420, 1446`).
     - Retirar del JSX el bloque `Servicio Voluntario (0% Imp.)` (`lines 2008-2056`), la fila `Servicio Voluntario (0%):` (`lines 2075-2080`), el bloque `Descuento Global ($):` (`lines 2089-2099`) y la lista legacy editable `pagosRegistrados` con `<Trash2>` (`lines 2102-2148`).
     - Añadir prop `subcuentasFacturadas?: PosOrden[]` y estado `selectedQtyByItemId: Record<string, number>` con controles inline `[-] k / N [+]` cuando `Number.isInteger(it.cantidad) && it.cantidad > 1` y el ítem está marcado.
     - Renderizar al final de la columna izquierda los ítems ya facturados de `subcuentasFacturadas` con `checkbox` `checked disabled` y badge `Facturado · {consecutivo} ({metodo})`.
     - Corregir el cuadro de resumen (`lines 2059-2086`) para que siempre muestre `Subtotal Consumo` = `esSeleccionParcial ? sumaSeleccionados : subtotalPendiente`, `Domicilio` solo cuando `!esSeleccionParcial && costo_domicilio > 0`, y `Total a Pagar` = `montoACobrarAhora` (ej. `$118.000` y nunca `$307.000`).
     - En el botón de confirmación (`line 2723`), reemplazar `<Plus className="w-4 h-4" />` por `<Check className="w-4 h-4" />` para mostrar `Cobro Parcial ($118.000)` sin `+`, e invocar un nuevo callback `onConfirmarCobroSubcuenta?: (payload: ConfirmarCobroSubcuentaPayload) => Promise<boolean>` cuando `esSeleccionParcial === true`.
- **Riesgos de regresión:** Navegación por teclado en `F12` (`ArrowLeft/Right/Up/Down`, `Space`, `Ctrl+Enter`), modo `ABONO_CARTERA` (`PosCreditsPortfolioView`), y compatibilidad de `tests/servicioVoluntarioPropina.test.ts`.
- **3 pasos de verificación:**
  1. `npx vitest run tests/posSplitBillingEngine.test.ts tests/servicioVoluntarioPropina.test.ts`
  2. `npm run typecheck`
  3. Verificar en tests unitarios que mesa de `$307.000` con selección parcial de `$118.000` calcula `Subtotal Consumo = $118.000` y `Total a Pagar = $118.000`, y que `1 de 2` en línea de `$70.000` cobra `$35.000` dejando `$35.000` pendientes.

---

### `WP-SPLIT-02` — Acción `FACTURAR_SUBCUENTA_ORDEN` en Backend 0-SQL, Outbox y `LanStore :4545`

- **Objetivo:** Implementar la ejecución atómica, idempotente y sin doble conteo de `FACTURAR_SUBCUENTA_ORDEN` en Cloud (`app/api/pos/route.ts`), enrutamiento/outbox (`lib/posLanRouting.ts`, `lib/posOutboxSyncEngine.ts`) y nodo local Rust (`src-tauri/src/main.rs` en vivo + replay overlay + arqueos X/Z).
- **Archivos exactos a tocar:**
  - `[MODIFICAR]` `lib/posLanRouting.ts`
  - `[MODIFICAR]` `lib/posOutboxSyncEngine.ts`
  - `[MODIFICAR]` `lib/posMultiTerminal.ts`
  - `[MODIFICAR]` `app/api/pos/route.ts`
  - `[MODIFICAR]` `src-tauri/src/main.rs`
  - `[MODIFICAR]` `tests/posOutboxSyncEngine.test.ts` (o `[NUEVO]` `tests/posSplitOutboxSync.test.ts`)
- **Cambios precisos por archivo:**
  1. `lib/posLanRouting.ts` y `lib/posMultiTerminal.ts`:
     - Registrar `'FACTURAR_SUBCUENTA_ORDEN'` en `CANONICAL_POS_ACTIONS` (`posLanRouting.ts:74`) y en `COMANDERO_FORBIDDEN_ACTIONS` (`posMultiTerminal.ts:7`).
  2. `lib/posOutboxSyncEngine.ts`:
     - Añadir `'FACTURAR_SUBCUENTA_ORDEN'` a `ORDER_ACTIONS` (`line 46`) y `GROUP_UPDATE_BARRIER_ACTIONS` (`line 309`).
     - Incluir `'sub_orden_id'` en `REMAP_SCALAR_FIELDS`, `extractOutboxDependencyKeys` y `extractOutboxBlockingKeys` (`orden:${orden_origen_id}`, `orden:${sub_orden_id}`), y remapear `selections[].item_id` en `remapOutboxOperationPayload`.
  3. `app/api/pos/route.ts`:
     - Autorizar `'FACTURAR_SUBCUENTA_ORDEN'` en la lista de acciones de caja (`line 1117`).
     - En `SYNC_OUTBOX_BATCH` (`line 6120`), si `subData?.orden?.id` responde para `FACTURAR_SUBCUENTA_ORDEN`, mapear `rawOp.sub_orden_id -> subData.orden.id` sin sobrescribir `rawOp.orden_origen_id`! (Crítico: evitar que `idMap[orden_origen_id]` apunte a la sub-orden hija).
     - Implementar handler `if (action === 'FACTURAR_SUBCUENTA_ORDEN')`:
       - Idempotencia por `sub_orden_id`: si `pos_ordenes` ya tiene `id = sub_orden_id` en `FACTURADA`, devolver `{ success: true, alreadyInvoiced: true, orden: existingSub }`.
       - Validar candado `evaluateCheckoutLock` sobre `orden_origen_id` y regla estricta `WP-F4-06` si `pago_credito > 0` (con soporte `resolveOrCreateContingencyCreditClient` cuando `fromOutboxBatchGlobal === true`).
       - Validar ítems activos de `orden_origen_id`; si las selecciones cubren el 100% de las unidades restantes, redirigir limpiamente al flujo final `FACTURAR_ORDEN` sobre `orden_origen_id`.
       - Crear `sub_orden_id` invocando `rpc_abrir_o_agregar_orden` con `orden_id: sub_orden_id, canal_venta: parent.canal_venta, mesa_numero: null, items: []` (asigna `POS-YYMMDD-XXXXX` oficial sin alterar `pos_mesas`).
       - Para cada selección: si `k === item.cantidad`, `UPDATE pos_orden_items SET orden_id = sub_orden_id, estado_comanda = 'ENTREGADO' WHERE id = item.id AND orden_id = orden_origen_id`; si `k < item.cantidad`, restar `cantidad = N - k` y `subtotal = subtotal - subChild` en el ítem padre e insertar el nuevo `pos_orden_items` (`id = new_item_id`, `orden_id = sub_orden_id`, `cantidad = k`, `subtotal = subChild`, `estado_comanda = 'ENTREGADO'`).
       - Ejecutar `await recalcularTotalesOrden(orden_origen_id)` para que la orden padre quede con el saldo pendiente exacto.
       - Invocar `supabase.rpc('rpc_facturar_orden', ...)` sobre `sub_orden_id` con `propina: 0, descuento: 0`.
       - Actualizar `pos_ordenes` de `sub_orden_id` estampando `mesa_numero: parent.mesa_numero`, `mesas_unidas: parent.mesas_unidas`, `estado_cocina: 'ENTREGADO'`, `mesero_nombre: parent.mesero_nombre`, `comandera_origen_id: parent.comandera_origen_id`, `comandera_origen_nombre: parent.comandera_origen_nombre`, `creado_por_usuario: parent.creado_por_usuario` y `observaciones` con `[SPLIT-PARENT:${orden_origen_id}]` (+ `[REF-OFFLINE: ...]` si aplica).
       - En `GET /api/pos` (`lines 350-415`): garantizar que si existe alguna orden `ABIERTA`/`PRECUENTA` de fecha anterior con subcuentas facturadas, o del día actual, las `FACTURADA` del día ya vienen incluidas sin duplicar.
  4. `src-tauri/src/main.rs` (`LanStore :4545`):
     - Agregar `"FACTURAR_SUBCUENTA_ORDEN"` a las whitelists de acciones mutadoras/outbox (`lines 7228, 7291`), al handler vivo (`line 8497`) y a `apply_pending_overlay_on_root` (`line 2262`).
     - En `LanStore`, validar cliente crédito estricto (`WP-F4-06`), descontar/mover las unidades seleccionadas de `O_parent` recalculando `Self::recalculate_order_totals_with_tax(ord_parent)`, insertar `O_child` en `root["ordenes"]` con `id = sub_orden_id`, `estado = "FACTURADA"`, `estado_cocina = "ENTREGADO"`, `consecutivo = "OFF-{CAJA}-{YYMMDD}-{SEQ}"`, `mesa_numero = parent_mesa`, `observaciones = "[SPLIT-PARENT:<parent_id>] ..."`, `sesion_caja_id` activo y `flujo_seq = next_off_seq()`, registrar cargo en cartera si `pago_credito > 0`, **NO liberar `root["mesas"]`**, y ejecutar `Self::recompute_consolidado_and_flujo_on_root(&mut root, &req_caja_nombre)`.
     - Agregar tests Rust en `#[cfg(test)]` verificando: 2 cobros parciales + 1 cobro final en `LanStore`, mesa abierta hasta el 3er cobro, suma exacta en `compute_shift_totals_on_root` / `apply_cierre_turno_on_root` sin doble conteo, y adición de nuevo ítem tras el 1er cobro parcial.
- **Riesgos de regresión:** Remapeo accidental de `orden_origen_id` en `SYNC_OUTBOX_BATCH` (mitigado usando campo dedicado `orden_origen_id` + `sub_orden_id`), liberación prematura de `pos_mesas`, o doble conteo en arqueo `X`/`Z`.
- **3 pasos de verificación:**
  1. `cargo test --manifest-path src-tauri/Cargo.toml`
  2. `npx vitest run tests/posSplitBillingEngine.test.ts`
  3. `npm run typecheck`

---

### `WP-SPLIT-03` — Orquestación UI de Comprobantes Independientes, Impresión/PDF y `F5 Ventas`

- **Objetivo:** Conectar `PosCheckoutModal`, `usePosOrderMutations`, `PosAppShell` y `PosSalesHistoryView` para que cada cobro parcial emita e imprima al instante su propio `COMPROBANTE DE PAGO` (solo con sus ítems), bloquee los ítems cobrados en la mesa abierta, cierre la mesa únicamente al cobrar el 100% restante y muestre el badge `Subcuenta · Mesa X` en `F5 Historial de Ventas`.
- **Archivos exactos a tocar:**
  - `[MODIFICAR]` `hooks/pos/usePosOrderMutations.ts`
  - `[MODIFICAR]` `components/pos/PosAppShell.tsx`
  - `[MODIFICAR]` `components/pos/PosSalesHistoryView.tsx`
- **Cambios precisos por archivo:**
  1. `hooks/pos/usePosOrderMutations.ts`:
     - Implementar `executeConfirmarCobroSubcuenta(payload)`:
       - Construye `sub_orden_id = generatePosUuid()` y `selections` con `new_item_id = generatePosUuid()` para líneas divididas `k < N`.
       - Invoca `executePosAction('FACTURAR_SUBCUENTA_ORDEN', ...)`.
       - Construye `ThermalTicketData` (`COMPROBANTE DE PAGO` / `DOCUMENTO EQUIVALENTE ELECTRÓNICO POS`) **únicamente con los ítems y cantidades cobradas en esa subcuenta**, su propio `consecutivo`, medio de pago, recibido/cambio y discriminación Impoconsumo `8%`/`0%` (`propina: 0`, `descuento: 0`).
       - Actualiza `lastPayment`, encola impresión térmica + PDF (`enqueueThermalPrintJob` → `Comprobantes_de_Pago/`), actualiza optimistamente `ordenes` (actualizando ítems/totales de `O_parent` e insertando `O_child` `FACTURADA` sin cerrar `ordenActivaId` ni liberar `mesas`), registra `onCreditOrderInvoiced` si `pago_credito > 0`, y retorna `true` para que `PosCheckoutModal` deje listos los ítems restantes.
     - En `executeConfirmarCobro` (liquidación del 100% restante de `O_parent`): asegurar que `ticketData.items` incluya únicamente los `itemsActivos` restantes de `O_parent` (`propina: 0`, `descuento: 0`) y cierre la mesa como hoy.
  2. `components/pos/PosAppShell.tsx`:
     - Calcular `subcuentasFacturadasActiva` filtrando `ordenes` (`estado === 'FACTURADA'` y `extractSplitParentOrderId(o.observaciones) === ordenActiva.id`) y pasarlo a `<PosCheckoutModal />` (`line 8292`) junto con `onConfirmarCobroSubcuenta={handleConfirmarCobroSubcuenta}`, retirando los callbacks obsoletos `onRegistrarPagoParcial` / `onEliminarPagoParcial`.
  3. `components/pos/PosSalesHistoryView.tsx`:
     - Mostrar un badge discreto `Cuenta Dividida` cuando `extractSplitParentOrderId(o.observaciones)` esté presente, sanitizando `[SPLIT-PARENT:...]` en el detalle visual de observaciones para que reimpresión, devolución por ítem y anulación con PIN operen de forma 100% nativa e individual sobre cada comprobante.
- **Riesgos de regresión:** Reimpresión en `F5`, devolución de ítems de una subcuenta o desincronización de `intentStoreRef` al actualizar `O_parent` mientras sigue abierta.
- **3 pasos de verificación:**
  1. `npm run typecheck`
  2. `npx vitest run tests/posEndToEndEcosystemParity.test.ts tests/posCashCloseCore.test.ts`
  3. Validar flujo completo: Mesa con 3 ítems (`2x A`, `1x B`, `1x C`) → Cobro 1 (`1x A + 1x B` en Datáfono) emite Factura #1 y mantiene mesa abierta con `1x A + 1x C` → Agregar `1x D` a la mesa → Cobro 2 (`1x A + 1x C + 1x D` en Efectivo) emite Factura #2 y libera la mesa; ambas facturas aparecen individuales en `F5` y cuadran exacto en Corte X/Z.

---

### `WP-PIN-01` — Motor Puro de PIN Único 4 Dígitos, Unicidad en Admin POS y Endpoints 3 Capas

- **Objetivo:** Garantizar unicidad estricta de PIN numérico de 4 dígitos en `/admin-pos` → `USUARIOS` y proveer resolución determinística de identidad por PIN en las 3 capas (Online `/api/pos` + `/api/pos/comandero-bridge`, LAN `:4545` `/lan/verify-waiter-pin`, y Offline SHA-256).
- **Archivos exactos a tocar:**
  - `[NUEVO]` `lib/posPinAuthEngine.ts`
  - `[MODIFICAR]` `lib/posAdminUsersClientsHelpers.ts`
  - `[MODIFICAR]` `app/api/operarios/route.ts`
  - `[MODIFICAR]` `components/admin-pos/AdminUsuariosPersonalPanel.tsx`
  - `[MODIFICAR]` `app/api/pos/route.ts`
  - `[MODIFICAR]` `app/api/pos/comandero-bridge/route.ts`
  - `[MODIFICAR]` `src-tauri/src/main.rs`
  - `[NUEVO]` `tests/posPinAuthEngine.test.ts`
- **Cambios precisos por archivo:**
  1. `lib/posPinAuthEngine.ts` (cero imports React / `next/*`):
     - `isValidFourDigitPin(pin)`: `/^\d{4}$/.test(String(pin || '').trim())`.
     - `extractEffectiveOperarioPosPin(row)`: extrae el PIN efectivo (`pos_pin` si existe; si no, `password_pin` si cumple `^\d{4}$`).
     - `findDuplicatePosPinConflict(existingUsers, candidatePin, excludeUserId?)`: retorna el usuario activo en conflicto si otro registro activo tiene el mismo PIN de 4 dígitos.
     - `generateSuggestedUniqueFourDigitPin(usedPins)`: genera un PIN de 4 dígitos no trivial (evita `0000`, `1111`, `1234`) libre de colisión.
     - `resolveWaiterByFourDigitPinLocal(pin, operarios)`: evalúa `hashWaiterPin(op.id, pin)` contra todos los `operarios`, clasificando en `{ ok: true, waiter }` | `{ ok: false, code: 'INVALID_PIN' | 'AMBIGUOUS_PIN' | 'INSUFFICIENT_PERMISSIONS' | 'EMPTY_DIRECTORY' }`.
  2. `app/api/operarios/route.ts` y `lib/posAdminUsersClientsHelpers.ts`:
     - En `GET /api/operarios`: incluir `pin_conflict: boolean` (sin exponer el PIN en texto plano, calculando en servidor si 2 o más usuarios activos comparten el mismo PIN efectivo de 4 dígitos) y `has_valid_4digit_pin: boolean`.
     - En `POST` y `PUT /api/operarios`: si el usuario queda `activo !== false` y el PIN efectivo resultante es de 4 dígitos (y exigir PIN de 4 dígitos si el cargo tiene `acceso_comandas`), verificar contra `libro_caja_usuarios` activos que ningún otro usuario tenga ese mismo PIN; si hay colisión, responder `409` con `code: 'DUPLICATE_POS_PIN'` y el nombre del colaborador que ya lo usa.
  3. `components/admin-pos/AdminUsuariosPersonalPanel.tsx`:
     - Reemplazar el default peligroso `useState('1234')` (`lines 108, 172`) por campo vacío con botón `"Generar PIN 4 dígitos"` o entrada explícita de 4 dígitos.
     - Mostrar badge de advertencia `"PIN duplicado — Cambiar"` en la tabla si `op.pin_conflict === true` o `"Falta PIN 4 dígitos"` si su cargo opera comanderas y `!op.has_valid_4digit_pin`.
  4. `app/api/pos/route.ts`, `app/api/pos/comandero-bridge/route.ts` y `src-tauri/src/main.rs`:
     - Añadir acción `VERIFY_COMANDERO_PIN_LOGIN` en `POST /api/pos` y `POST /api/pos/comandero-bridge`: valida `^\d{4}$` contra usuarios activos en `libro_caja_usuarios` + `pos_cargos`, rechaza `409 AMBIGUOUS_PIN` si hubiera duplicados legados, `403 INSUFFICIENT_PERMISSIONS` si es domiciliario/sin acceso a comandas, `401 INVALID_PIN` si no existe, o `200 { ok: true, waiter }` con el `OperarioPos` sanitizado + `pin_hash`.
     - Añadir ruta `POST /lan/verify-waiter-pin` y función pura `verify_waiter_pin_against_operarios` en `src-tauri/src/main.rs` (con tests unitarios en Cargo) que verifica `sha256_hex("pospin:{id}:{pin}")` sobre `root["operarios"]` detectando unicidad exacta (`matches.len() == 1` vs `> 1` `AMBIGUOUS_PIN`).
- **Riesgos de regresión:** Edición en `/admin-pos` de usuarios administrativos con contraseña larga alfanumérica (deben poder usar `useSeparatePosPin` de 4 dígitos para comandera sin bloquear su contraseña Web larga).
- **3 pasos de verificación:**
  1. `npx vitest run tests/posPinAuthEngine.test.ts`
  2. `cargo test --manifest-path src-tauri/Cargo.toml verify_waiter_pin`
  3. `npm run typecheck`

---

### `WP-PIN-02` — Login Limpio Solo-PIN de 4 Dígitos en Comanderas PC y Android (Cero Grilla)

- **Objetivo:** Retirar por completo la grilla de nombres/tarjetas de usuarios en Comanderas (PC, Web y Android APK) y presentar desde el arranque únicamente el input limpio de PIN de 4 dígitos con foco automático, teclado numérico físico/táctil y resolución automática en 3 capas (Local/Offline → LAN `:4545` → Cloud).
- **Archivos exactos a tocar:**
  - `[MODIFICAR]` `lib/comanderoLanClient.ts`
  - `[MODIFICAR]` `lib/posApiClient.ts`
  - `[MODIFICAR]` `components/comandero/ComanderoPinScreen.tsx`
  - `[MODIFICAR]` `components/comandero/ComanderoMobileApp.tsx`
  - `[MODIFICAR]` `components/pos/PosWaiterPinGate.tsx`
  - `[MODIFICAR]` `components/pos/PosAppShell.tsx`
- **Cambios precisos por archivo:**
  1. `lib/comanderoLanClient.ts` y `lib/posApiClient.ts`:
     - Persistir y leer en `localStorage` (`eliana_comandero_operarios_cache_v1`) la última lista válida de `operarios` recibida en `fetchComanderoStateSmart` (`!isLite && operarios.length > 0`) para garantizar login por PIN 100% offline tras reinicio del APK.
     - Exponer helper unificado `authenticateComanderoByFourDigitPin({ pin, operarios, lanHost, lanKey, cloudBridgeConfig? })`:
       1) Evalúa `resolveWaiterByFourDigitPinLocal(pin, operarios)` en `<1 ms`. Si da `OK` o `AMBIGUOUS_PIN` o `INSUFFICIENT_PERMISSIONS`, responde de inmediato.
       2) Si el directorio local está vacío (`EMPTY_DIRECTORY`) o dio `INVALID_PIN` habiendo conectividad (por si un PIN acaba de crearse en `/admin-pos`), intenta `POST /lan/verify-waiter-pin` (`:4545`) → fallback `VERIFY_COMANDERO_PIN_LOGIN` en Cloud.
  2. `components/comandero/ComanderoPinScreen.tsx` (Android / Móvil):
     - Eliminar por completo `selectedWaiter`, `waiterCardRefs`, `focusedIdx`, `"Selecciona tu Usuario"` y la grilla `meseros.map(...)`.
     - Renderizar desde el segundo `0` únicamente la tarjeta centrada de **Ingreso por PIN (4 dígitos)**: 4 casillas visuales `•`, captura directa de teclado físico (`0-9`, `Backspace`, `Delete`/`Escape` para limpiar, `Enter`), teclado numérico táctil de 12 teclas (`1..9`, `LIMPIAR`, `0`, `BORRAR`), auto-validación inmediata al digitar el 4º número y mensajes claros (`PIN incorrecto`, `PIN duplicado en sistema`, `Sin permiso de comandera`).
  3. `components/comandero/ComanderoMobileApp.tsx`:
     - Retirar el `useEffect` de auto-login silencioso con `SAVED_WAITER_KEY` (`lines 167-177`) e hidratar `state.operarios` inicialmente desde `loadCachedComanderoOperarios()` para disponibilidad offline inmediata.
  4. `components/pos/PosWaiterPinGate.tsx` y `components/pos/PosAppShell.tsx` (Comandera PC / Web):
     - Eliminar por completo `pendingWaiter`, `waiterCardRefs`, `focusedIdx`, atajos `1..N` de selección de tarjeta y la grilla `meserosList.map(...)`.
     - Mostrar directamente el panel limpio de **PIN de 4 dígitos** con `autoFocus` permanente (re-enfocando al hacer clic o pulsar dígitos), teclado numérico táctil siempre disponible (quitar `sm:hidden` de `line 369` para monitores táctiles Windows de Comandera PC) y auto-disparo al completar 4 dígitos o pulsar `Enter`.
- **Riesgos de regresión:** Bloqueo de foco cuando se abre el modal de PIN de Admin para Ajustes/Impresoras (`showAdminAuthModal` / `PosSupervisorPinModal` deben pausar el listener global de dígitos de la pantalla de fondo).
- **3 pasos de verificación:**
  1. `npm run typecheck`
  2. `npm run build:desktop` y `npm run build:comandero`
  3. Confirmar que ni `ComanderoPinScreen.tsx` ni `PosWaiterPinGate.tsx` renderizan nombres de usuarios antes de ingresar el PIN y que al digitar 4 dígitos válidos entra directo al mapa de mesas del operario correspondiente.

---

### `WP-UPD-01` — Punto de Montaje Global del Botón `Actualizar` desde el Inicio en Cajas y Comanderas

- **Objetivo:** Hacer visible y accionable el botón **`Actualizar`** apenas se abre el aplicativo en **Caja Principal**, **Caja Auxiliar**, **Comandera PC** y **Comandera Android**, sin requerir inicio de sesión ni apertura de turno previos.
- **Archivos exactos a tocar:**
  - `[NUEVO]` `components/pos/PosGlobalUpdateBanner.tsx`
  - `[MODIFICAR]` `pos-desktop/main.tsx`
  - `[MODIFICAR]` `components/pos/PosShiftGateModal.tsx`
  - `[MODIFICAR]` `components/pos/PosAppShell.tsx`
  - `[MODIFICAR]` `components/brand/ElianaBrandStandbyScreen.tsx`
  - `[MODIFICAR]` `components/pos/PosFirstTimeTerminalWizard.tsx`
  - `[MODIFICAR]` `components/comandero/ComanderoMobileApp.tsx`
  - `[MODIFICAR]` `components/comandero/ComanderoPinScreen.tsx`
  - `[MODIFICAR]` `components/comandero/ComanderoTablesScreen.tsx`
  - `[MODIFICAR]` `components/comandero/ComanderoLanSetupScreen.tsx`
  - `[NUEVO]` `tests/posUpdaterStartupVisibility.test.ts`
- **Cambios precisos por archivo:**
  1. `components/pos/PosGlobalUpdateBanner.tsx` (cero `next/*`):
     - Componente compacto reutilizable `<PosUpdateActionButton />` que recibe `{ available, targetVersion, installing, progress, error, onTriggerUpdate }` y muestra `Actualizar v{targetVersion}` (o `Actualizar`), progreso `Descargando X%...` / `Instalando...` y feedback inline de error si `error` está presente.
  2. `pos-desktop/main.tsx`:
     - En `bootstrap` (`line 237`), resolver `const ver = await getDesktopAppVersion()` de forma síncrona al flujo antes de evaluar versiones.
     - Unificar `const hasPendingDesktopUpdate = binaryUpdateAvailable || hubState.hasAppUpdate;` y `const targetDesktopVersion = binaryUpdateVersion || hubState.targetVersion;` en **todas** las ramas de renderizado (`PosFirstTimeTerminalWizard`, `COMANDERO` → `PosAppShell`, `HUB`, `POS` → `PosAppShell`, `ElianaBrandStandbyScreen`, y `ElianaLoginSurface`).
     - Agregar reintentos cortos automáticos (`6s` y `20s`) cuando el primer `checkUpdates()` de arranque falle por red aún conectando, además de listener `window.addEventListener('online', () => void checkUpdates())`.
     - Pasar `updateError` a `ElianaLoginSurface`, `PosAppShell`, `PosFirstTimeTerminalWizard` y `ElianaBrandStandbyScreen`.
  3. `components/pos/PosShiftGateModal.tsx` y `components/pos/PosAppShell.tsx`:
     - Propagar `{ hasPendingUpdate, targetUpdateVersion, installingUpdate, updateProgress, updateError, onInstallAndRestart }` hacia `<PosOpenShiftGate />` (`PosAppShell.tsx:5200`), la vista `"TURNO ACTIVO DE OTRO USUARIO"` (`PosAppShell.tsx:5028`), `readOnlyDailyCloseView` (`PosAppShell.tsx:5133`) y `<ElianaBrandStandbyScreen />` (`PosAppShell.tsx:4872`), renderizando `<PosUpdateActionButton />` en la cabecera de cada una.
     - En la barra superior principal de `PosAppShell.tsx` (`lines 5595-5640`), renderizar también `<PosUpdateActionButton />` en el bloque `< lg` (y actualizar el punto azul de `MoreVertical` en `line 5624` con `|| hasPendingUpdate`) para que monitores táctiles o con zoom `125%+` nunca lo oculten.
  4. `components/brand/ElianaBrandStandbyScreen.tsx` y `components/pos/PosFirstTimeTerminalWizard.tsx`:
     - Aceptar slot/props opcionales de actualización en la esquina superior; en `ElianaBrandStandbyScreen`, detener propagación (`e.stopPropagation()`) en `onPointerDown` y `onClick` del botón `Actualizar` para que el clic ejecute la actualización directamente.
  5. Android Comandera (`ComanderoMobileApp.tsx`, `ComanderoPinScreen.tsx`, `ComanderoTablesScreen.tsx`, `ComanderoLanSetupScreen.tsx`):
     - Añadir reintento rápido en `checkApkVersion` (`6s` / evento `'online'`), pasar `updateAvailableVersion` + `onTriggerUpdate` también a `ComanderoLanSetupScreen` y `ElianaBrandStandbyScreen`, y estandarizar el texto visible del botón a **`Actualizar v{updateAvailableVersion}`** en todas las pantallas.
- **Riesgos de regresión:** Mostrar dos botones `Actualizar` duplicados en la misma vista (mitigado montándolo exclusivamente en el header de la superficie activa en cada rama `if/return`) o que `ElianaBrandStandbyScreen` capture el `pointerdown` antes del botón (mitigado ignorando eventos originados dentro de `[data-eliana-no-wake="true"]` en el listener `capture` de `ElianaBrandStandbyScreen.tsx:66-70`).
- **3 pasos de verificación:**
  1. `npx vitest run tests/posUpdaterStartupVisibility.test.ts`
  2. `npm run typecheck`
  3. `npm run build:desktop` y `npm run build:comandero`

---

## PARTE 4 — ORDEN DE EJECUCIÓN Y 6 COMPUERTAS OBLIGATORIAS DE CIERRE

### Orden Secuencial Recomendado para Gemini Helium Medium
1. `WP-SPLIT-01` (Motor puro split + UI limpia `F12`)
2. `WP-SPLIT-02` (Backend 0-SQL + Outbox + `LanStore :4545` Rust)
3. `WP-SPLIT-03` (Orquestación comprobantes independientes + impresión/PDF + `F5`)
4. `WP-PIN-01` (Motor puro PIN 4 dígitos + unicidad `/admin-pos` + endpoints 3 capas)
5. `WP-PIN-02` (UI limpia solo-PIN sin grilla en Comanderas PC y Android)
6. `WP-UPD-01` (Montaje global del botón `Actualizar` desde el segundo 0 en Cajas y Comanderas)
7. Actualización final de `docs/PROJECT_CONTEXT.md` (`< 350` líneas) registrando los nuevos contratos.

### Las 6 Compuertas Obligatorias de Cierre (Exit Gates)

1. **Compuerta 1 — Tipado Estricto TypeScript (`0` errores):**
   - Comando: `npm run typecheck`
   - Criterio: `tsc --noEmit` finaliza con código `0`, sin `any` implícitos ni rupturas de contratos en `PosCheckoutModal`, `PosAppShell`, `PosSalesHistoryView` o `/admin-pos`.
2. **Compuerta 2 — Suites Unitarias y de Paridad Vitest (`100%` verde):**
   - Comando: `npm run test:unit` (incluyendo obligatoriamente `tests/posSplitBillingEngine.test.ts`, `tests/posPinAuthEngine.test.ts`, `tests/posUpdaterStartupVisibility.test.ts`, `tests/servicioVoluntarioPropina.test.ts`, `tests/posCashCloseCore.test.ts` y `tests/posEndToEndEcosystemParity.test.ts`).
   - Criterio: `0` tests fallidos.
3. **Compuerta 3 — Compilación y Pruebas Nativas Rust / `LanStore :4545` (`100%` verde):**
   - Comando: `cargo test --manifest-path src-tauri/Cargo.toml`
   - Criterio: Compilación limpia y aprobación de los tests de `FACTURAR_SUBCUENTA_ORDEN` (en vivo + replay overlay + cuadre de turno sin doble conteo + mesa abierta hasta liquidación total) y `verify_waiter_pin_against_operarios`.
4. **Compuerta 4 — Invariante Contable, Tributario DIAN y Cero Doble Conteo (Online + Offline):**
   - Verificación matemática automatizada en tests:
     - `F12` envía siempre `propina = 0` y `descuento = 0`; resumen `Subtotal Consumo / Total a Pagar` refleja exactamente la selección activa (`$118.000` y nunca `$307.000`), sin `+` en `Cobro Parcial`.
     - En una mesa dividida en `K` cobros parciales + `1` cobro final (incluyendo desdoble `1 de 2` en línea `cantidad > 1` y adición de nuevos ítems intermedios), se emiten `K + 1` comprobantes `FACTURADA` independientes, la mesa solo pasa a `LIBRE` en el cobro `K + 1`, y la suma por canal (`EFECTIVO`, `DATAFONO`, `TRANSFERENCIA`, `CREDITO`, `MIXTO`), base gravable `8%`, Impoconsumo `8%`, excluido `0%` y Kardex en Cortes `X`, `Z` y `Z General` coincide al peso con una venta única sin duplicar un solo centavo.
5. **Compuerta 5 — Seguridad RBAC y Unicidad Estricta de PIN de 4 Dígitos en 3 Capas:**
   - Verificación automatizada en tests:
     - Ninguna pantalla de Comandera (PC, Web, Android) renderiza nombres o tarjetas de usuarios antes de autenticar el PIN.
     - `/api/operarios` rechaza con `409 DUPLICATE_POS_PIN` cualquier intento de asignar a dos usuarios activos el mismo PIN de 4 dígitos, y el motor en las 3 capas (Local SHA-256, LAN `:4545`, Cloud) bloquea colisiones heredadas (`AMBIGUOUS_PIN`) y usuarios sin permiso (`INSUFFICIENT_PERMISSIONS`).
6. **Compuerta 6 — Empaquetado Multi-Terminal (Desktop + APK Comandero + Next.js) y Visibilidad `Actualizar` en Frío:**
   - Comandos: `npm run build:desktop` y `npm run build:comandero` (y `npm run build` web).
   - Criterio: Bundles `dist-desktop/` y `dist-comandero/` generados sin errores, confirmando que el botón `Actualizar` se renderiza desde el arranque en Login de Cajas, `PosOpenShiftGate` (pre-turno con sesión cacheada), `Standby`, `Wizard`, `PosAppShell` (`< lg` y `>= lg`) y pantalla PIN de Comanderas PC/Android.

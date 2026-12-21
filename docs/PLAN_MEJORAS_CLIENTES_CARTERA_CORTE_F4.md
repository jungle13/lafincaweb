# AUDITORÍA Y PLAN DE MEJORAS FASE 4 — CLIENTES, CARTERA, PROPINA, CARPETAS Y CORTE DE CAJA

**Proyecto:** ELIANA POS / La Finca  
**Arquitectura:** Antigravity Carbon → Ejecución Atómica Helium Medium  
**Referencia Base:** `docs/PROJECT_CONTEXT.md`  
**Invariante Global:** **Cero imports `next/*`** en `lib/*`, `hooks/pos/*`, `components/pos/*` y `components/comandero/*` (compatibilidad estricta con `vite.desktop.config.ts` y `vite.comandero.config.ts`).

---

## 1. Diagnóstico con Evidencia Exacta de Código y `SELECT` en Supabase (7 Frentes)

### Frente 6 (Crítico) — Dos Turnos `ABIERTA` Simultáneos en la Misma Caja + Descuadres en Consolidado (`$21.000`) y Saltos en Bitácora

> **Nota de esquema real auditado en Supabase (`execute_sql`):** la tabla física de turnos de caja en PostgreSQL se llama **`public.libro_caja_sesiones`** (referenciada conceptualmente como `pos_turnos_caja`).

#### A. Evidencia SQL en vivo (`SELECT` de solo lectura en Supabase)
1. **7 turnos huérfanos en `estado = 'ABIERTA'` simultáneos en producción/pruebas y `caja_id = NULL` en todas las filas:**
   - Consulta sobre `public.libro_caja_sesiones`: existen **7 filas con `estado = 'ABIERTA'`** de fechas anteriores (incluyendo la fila `01090e50-e38d-47df-908d-bb2e462bff51` del `2026-12-14`, `Turno #4`, que tiene **`hora_cierre` poblada pero `estado = 'ABIERTA'`**), y **`caja_id` es `NULL` en el 100% de las filas**.
2. **Ausencia total de índice único parcial en `pg_indexes`:**
   - `libro_caja_sesiones` solo posee `libro_caja_sesiones_pkey (id)` y el índice **no único** `idx_libro_caja_sesiones_fecha_caja_estado ON (fecha, caja_nombre, estado)`. PostgreSQL permite insertar múltiples filas `ABIERTA` para la misma `caja_nombre` / `caja_id`.

#### B. Causa raíz exacta de los 2 turnos `ABIERTA` simultáneos (`Turno #2` Base `$200.000` y `Turno #1` Base `$600.000`)
1. **`LanStore` (`src-tauri/src/main.rs:2544-2645`, `apply_abrir_turno_on_root`) nunca valida si ya existe un turno `ABIERTA` en esa caja:**
   - Calcula `numero_turno = max_turno + 1` (`Turno #2`), genera un nuevo UUID local con `base_inicial = $200.000` e invoca `upsert_session_in_arrays(root, ses_obj)` (`main.rs:2232-2257`), que **agrega el nuevo UUID `ABIERTA` a `root["sesiones"]` y `root["sesionesHoy"]` sin cerrar ni reutilizar el `Turno #1` (`ABIERTA`, `$600.000`)** presente en el snapshot.
2. **Colisión Offline/LAN ↔ Cloud en `LanStore::write_state` (`src-tauri/src/main.rs:729-859`) y `apply_pending_overlay` (`main.rs:1982`):**
   - Cuando `GET /api/pos` hidrata `LanStore` mientras `pendingOps` aún contiene `ABRIR_TURNO_CAJA`, el snapshot nube trae `Turno #1 (ABIERTA, $600.000)` y `apply_pending_overlay` vuelve a inyectar `Turno #2 (ABIERTA, $200.000)` sobre `sesiones` y `sesionesHoy`, dejando **dos turnos `ABIERTA` activos en la misma `CAJA PRINCIPAL`**.
3. **Filtro por fecha e inserción incompleta en `app/api/pos/route.ts:1195-1207, 1380-1395`:**
   - `ABRIR_TURNO_CAJA` filtra `.eq('fecha', todayStr)` antes de buscar `s.estado === 'ABIERTA'`, ignorando turnos abiertos de días previos y permitiendo condición de carrera (TOCTOU) al no existir `UNIQUE INDEX ... WHERE estado = 'ABIERTA'`.
   - En `route.ts:1381`, `nextTurno = Number(prevSesiones?.[0]?.numero_turno || 0) + 1` calcula el consecutivo sobre **todas las cajas mezcladas** en vez de `sesionesCaja`.
   - En `route.ts:1383-1395`, `insertSesionPayload` **no incluye `caja_id: targetCajaRow?.id || null`**, dejando `caja_id = NULL` en BD.

#### C. Causa raíz exacta de `TOTAL RESTAURANTE HOY = $21.000` (con `Turno #1` cerrado en `$190.800` y turno actual en `$104.000`)
- **`LanStore` nunca recalcula `consolidadoDia` ni el `total_vendido` vivo de `sesionesHoy`:**
  - En `src-tauri/src/main.rs:729-800` (`write_state`) y `5428-5596` (`FACTURAR_ORDEN`), `root["consolidadoDia"]` queda **congelado** con el valor del último snapshot online (`$21.000`, cuando solo había 1 orden cobrada en nube).
  - En `components/pos/PosAppShell.tsx:1627-1657`, el frontend recalcula localmente `resumenDia` cuando `!isOnline || lanConnected` (por eso *Mi Turno* muestra `$104.000`), pero **`consolidadoDia` (`PosAppShell.tsx:349, 721-723`) jamás se recalcula en cliente ni en `LanStore`**, quedando estancado en `$21.000`.

#### D. Causa raíz exacta de los saltos en `Bitácora Cronológica del Turno` (`200.000` → `+21.000 = 221.000` → `+30.000 = 693.000` → `+15.000 = 215.000` → `+59.500 = 294.500`) y `Apertura:` vacía
1. **Tres bugs combinados en `flujoEfectivoDetallado` (`src-tauri/src/main.rs` + `app/api/pos/route.ts`):**
   - `apply_abrir_turno_on_root` (`main.rs:2593-2645`) y `apply_cierre_turno_on_root` (`main.rs:3415-3432`) **nunca limpian ni aíslan `root["flujoEfectivoDetallado"]` por `sesion_caja_id`**.
   - `FACTURAR_ORDEN` en `LanStore` (`main.rs:5428-5596`) **no inserta las ventas en efectivo en `flujoEfectivoDetallado`**, mientras que `MOVIMIENTO_EFECTIVO_CAJA` (`main.rs:2697, 2738`), `REGISTRAR_ABONO_CREDITO` (`main.rs:2998`) y `DEVOLVER_*` (`main.rs:3118`) **hacen `push`** sobre el arreglo heredado y calculan `efectivo_en_caja` con `compute_shift_totals_on_root(root, &ses_id, req_caja_nombre, base_inicial)` leyendo `base_inicial` de `root["sesionActiva"]` (que oscilaba entre `$600.000` del Turno #1 y `$200.000` del Turno #2).
   - En `app/api/pos/route.ts:535-541` (`matchesActiveScope`), cuando un registro tiene `sesion_caja_id = null`, cae en fallback `caja_nombre === cajaNombre`, mezclando movimientos de turnos anteriores ya cerrados del mismo día dentro del turno activo.
   - En `components/pos/PosCashCutView.tsx:1182-1231`, la tabla renderiza `row.efectivo_en_caja` precalculado heterogéneamente sin filtrar defensivamente por `sesion_caja_id === sesionActiva.id` ni recalcular el acumulado monotónico sobre las filas filtradas del turno activo.
2. **Por qué `Apertura:` aparece vacío (`"Turno #2 • Cajero: ... • Apertura: "`):**
   - `LanStore` (`src-tauri/src/main.rs:2581, 4539`) guarda `hora_apertura` como `"HH:MM"` (`colombia_hhmm_from_ms(ts)`, ej. `"14:35"`), no como ISO-8601 `TIMESTAMPTZ`.
   - `PosCashCutView.tsx:516` y `1178` llaman a `formatColombiaTime(sesionActiva.hora_apertura)`. En `lib/dateUtils.ts:25-29`, `new Date("14:35")` da `Invalid Date` (`Number.isNaN(dt.getTime()) === true`) y devuelve `""`. Además, si `"14:35"` viaja en `SYNC_OUTBOX_BATCH` hacia `app/api/pos/route.ts:1391` (`libro_caja_sesiones.hora_apertura TIMESTAMPTZ`), falla el casteo SQL.

---

### Frente 1 — Módulo `Gestionar Clientes` (CRUD en Shell) + Input Inteligente Obligatorio en `F12`

1. **Estado actual en Base de Datos (`SELECT` en Supabase):**
   - **Ya existe `public.pos_clientes`** con columnas: `id (UUID PK)`, `nombre (TEXT NOT NULL)`, `telefono (TEXT DEFAULT '')`, `telefono_normalizado (TEXT)`, `direccion`, `barrio`, `correo`, `notas`, `activo (BOOL DEFAULT true)`, `etiqueta`, `total_pedidos`, `total_comprado`, `ultima_compra_at`, `tipo_documento`, `numero_documento`, `digito_verificacion`, `tipo_persona`, `regimen_tributario`, `created_at`, `updated_at`.
   - Ya posee índice único parcial: `idx_pos_clientes_telefono_norm_unique ON pos_clientes (telefono_normalizado) WHERE telefono_normalizado IS NOT NULL AND length(telefono_normalizado) >= 7`.
   - `crm_clientes` ya tiene `pos_cliente_id UUID`.
   - **Brecha crítica en Cartera y Órdenes:** `pos_creditos_movimientos` y `pos_ordenes` **NO tienen columna `cliente_id`**. En datos reales de Supabase, `pos_creditos_movimientos` tiene un cargo activo (`cliente_nombre = 'Arturo'`, `cliente_telefono = NULL`, `monto = 59500`, `POS-261215-01269`) que **no existe en `pos_clientes`** (donde solo hay 4 filas).
2. **Brechas en API, Offline y UI:**
   - `app/api/admin-pos/clientes/route.ts:56-140` exige rol `ADMIN` (`403` para cajeros), no actualiza `telefono_normalizado` en `PUT`, permite borrado sin verificar saldo en `pos_creditos_movimientos` y no pasa por `SYNC_OUTBOX_BATCH`.
   - `GET /api/pos` (`app/api/pos/route.ts:410`) solo trae `id, nombre, telefono, direccion, barrio` con `.eq('activo', true)`, omitiendo `telefono_normalizado`, `notas`, `activo` y `updated_at`.
   - `src-tauri/src/local_db.rs` no tiene tabla `local_clientes` y `LanStore` (`src-tauri/src/main.rs`) no soporta acciones CRUD de clientes.
   - `components/pos/PosAssignClientModal.tsx:48, 119` (`Alt+C`) consulta `/api/crm?lite=1` (solo online) en vez del catálogo offline-first `pos_clientes`.
   - En `components/pos/PosCheckoutModal.tsx:2285-2337`, `CREDITO` y la pata crédito de `MIXTO` usan un `<input list="clientes-credito-list-modal">` alimentado únicamente por `creditosClientes` (deudores históricos, ni siquiera `pos_clientes`), **permitiendo digitar cualquier texto libre sin cliente registrado** tanto en UI como en `LanStore` (`main.rs:5482`), `app/api/pos/route.ts` y `rpc_facturar_orden`.

---

### Frente 2 — Mejoras Integrales al Módulo `CARTERA` (`PosCreditsPortfolioView.tsx`)

1. **Auditoría de Atajos (`hooks/pos/usePosKeyboardNavigation.ts:423-552` y `PosAppShell.tsx:2968-3020`):**
   - Ocupados: `F1` (Ventas), `F2` (Mesas), `Shift+F2` (Domicilios), `F3` (Productos), `Shift+F3` (Cocina), `F4` (Inventario/Salir Comandero), `Shift+F4` / `Alt+Z` (Corte), `F5` (Ventas/Dev), `F6` (Comanda/Nueva Venta), `Shift+F6` / `Alt+P` (Precuenta), `F7` (Entrada), `F8` (Salida), `F9` (CRM), `F10` (Cajón), `F11` (Mayoreo), `F12` (Cobrar), `Alt+C` (Asignar cliente a orden activa).
   - **Libres e intuitivos:** **`Shift+F5`** para `CARTERA` y **`Shift+F9`** para `CLIENTES` (`PosCreditsPortfolioView` hoy no tiene ningún shortcut ni badge `.eliana-kbd`).
2. **Auditoría de Scroll, Botón `Crear Cliente`, Filtros y Resumen de Recaudo:**
   - En `components/pos/PosCreditsPortfolioView.tsx:471`, `grid grid-cols-1 md:grid-cols-12` con `overflow-hidden` aplasta las dos columnas en viewports `< md`; además, dentro de cada ticket (`líneas 594-641`), **las listas de `Insumos Consumidos` e `Historial de Abonos Aplicados` no tienen `max-h` ni `overflow-y-auto`**, desbordando tarjetas con muchos ítems o abonos parciales.
   - No existe botón `+ Crear Cliente` en cabecera, no hay filtro por estado (`Con saldo pendiente` / `Paz y salvo` / `Todos`), búsqueda por `consecutivo` ni filtro de fechas/período, y la cabecera solo muestra `Total Cartera` sin **Resumen de Recaudo Total** discriminado en Efectivo, Datáfono y Transferencia. Además, `rpc_saldos_creditos_clientes` filtra `HAVING saldo > 0 OR MAX(created_at) >= NOW() - INTERVAL '30 days'`, ocultando clientes en paz y salvo de más de 30 días.

---

### Frente 3 — Unificación de `Registrar Abono` sobre el Modal Principal `F12` + Tirilla Obligatoria

- **Evidencia exacta (`components/pos/PosCheckoutModal.tsx:171-547`):**
  - Aunque `PosCreditsPortfolioView.tsx:681` invoca `<PosCheckoutModal checkoutMode="ABONO_CARTERA" ... />`, en `PosCheckoutModal.tsx:172-186` hace early-return hacia un subcomponente reducido aparte: **`PosAbonoCheckoutInner` (`líneas 189-547`)**.
  - `PosAbonoCheckoutInner` **no comparte la UX del modal `F12`**: sus botones de billetes (`líneas 415-432`) son píldoras pequeñas sin navegación por flechas/`ESPACIO` (`FocusZone = 'RIGHT_BILLETES'`), su modo `MIXTO` (`líneas 437-498`) exige llenar 3 campos manuales sin autocalcular el faltante en efectivo ni vueltas con grilla de billetes, y carece del flujo estándar centrado de `PosVentaCheckoutInner`.
  - En `components/pos/PosAppShell.tsx:6176`, `handleRegistrarAbonoCartera` construye el ticket `'COMPROBANTE DE ABONO CARTERA'`, pero `inferPdfCategoryFromTitle` (`lib/posHardwareBridge.ts:608-623`) lo archiva erróneamente en `Cierres_y_Tickets` en lugar de `Abonos`.

---

### Frente 4 — Propina / Servicio Voluntario SIEMPRE en `0%` (`$0`) por Defecto + Botón `10%` Neutro

1. **Bug visual y de orden en `components/pos/PosCheckoutModal.tsx:1950-1972` vs `1376`:**
   - En `línea 1950`, los botones se renderizan en orden `[0, 0.1, 0.05]` (`0%`, `10%`, `5%`), contradiciendo la navegación por flechas de `línea 1376` (`const pcts = [0, 0.05, 0.1]`).
   - En `líneas 1964-1965`, cuando `!isAct`, aplica `pct === 0.1 ? 'bg-blue-100/80 hover:bg-blue-100 border-blue-300 text-blue-900'`, haciendo que **`10%` luzca preseleccionado en azul claro aunque `0%` (`propinaValor === 0`) esté activo**.
2. **Auditoría de todos los orígenes de órdenes y cobros:**
   - `PosCheckoutModal.tsx:566`: `useState(0)` inicia en `0`, y en `ABONO_CARTERA` la propina estará oculta y forzada a `0`.
   - `hooks/pos/usePosOrderMutations.ts:242` (`createOptimisticOrderBase`), `1886` (`PRECUENTA`), `rpc_abrir_o_agregar_orden`, `rpc_tomar_pedido_crm_en_caja`, `components/comandero/ComanderoMobileApp.tsx` y `src-tauri/src/main.rs:1204, 4744`: inicializan `propina: 0`.
   - `lib/posConfig.ts:165, 241, 275`: define `porcentajePropinaSugerida: 10`, que en `lib/posHardwareBridge.ts:352-375` **imprime automáticamente una línea `SERV. VOLUNTARIO SUG. (10%)` y `TOTAL CON SERVICIO` en la `PRECUENTA` de `SALON_MESA`**. Para cumplir estrictamente que *nunca se pre-calcule propina activa sin selección explícita*, `DEFAULT_CONFIG_IMPRESION.porcentajePropinaSugerida` debe pasar a `0` por defecto y sanitizar configs existentes si no fue activado explícitamente, asegurando `propina = 0` en todos los canales (Salón, Mostrador, Domicilios, CRM, Comanderas y Abonos).

---

### Frente 5 — Reorganización de Carpetas en `Escritorio/Impresiones_POS/<YYYY-MM-DD>/`

- **Evidencia exacta (`lib/posHardwareBridge.ts:601-623, 987-1058, 1929, 2045, 2071` y `src-tauri/src/main.rs:6881-6922`):**
  - `PrintablePdfCategory` hoy es `'Comandas' | 'Prefacturas' | 'Facturas' | 'Recibos_Caja' | 'Cierres_y_Tickets'`.
  - Tras renombrar las tirillas en Fase 3 a `'COMPROBANTE DE PAGO'` y `'COMPROBANTE DE ABONO CARTERA'`, `inferPdfCategoryFromTitle` (`posHardwareBridge.ts:608-623`) sigue buscando `'FACTURA'` o `'VENTA'`, por lo que **ambos documentos caían por fallback en `Cierres_y_Tickets`**, y `PRECUENTA` caía en `Prefacturas` (`posHardwareBridge.ts:2071`).
  - En Rust (`src-tauri/src/main.rs:6881-6922`, comando `save_printable_pdf`), `sanitize_fs_segment(&category)` crea dinámicamente `Impresiones_POS/<YYYY-MM-DD>/<safe_cat>`, aceptando sin cambios estructurales los nuevos nombres con guion bajo (`Comprobantes_de_Pago`, `Abonos`, `Cierres_y_Tickets`, `Comandas`, `Precuentas`).

---

### Frente 7 — Rediseño Limpio y Usable de `Corte y Cuadre de Caja` (`PosCashCutView.tsx`)

- **Evidencia exacta en `components/pos/PosCashCutView.tsx`:**
  1. **Tabla sobrante:** `Ventas por Departamento (Turno)` en Columna 2 (`líneas 900-934`) añade ruido innecesario al arqueo operativo → **eliminar por completo**.
  2. **Cards DIAN duplicadas:**
     - Card 1 en Columna 1 (`líneas 673-697`): `Discriminación DIAN · Impoconsumo (8% — Form. 310)`.
     - Card 2 en Columna 2 (`líneas 936-964`): `Desglose Fiscal DIAN (Impoconsumo 8% · Form. 310)`.
     - **Solución:** eliminar Card 1 de Columna 1 y dejar **una única tarjeta fiscal DIAN limpia** en Columna 2.
  3. **Arqueo de Medios Electrónicos confuso e incompleto (`líneas 499-500, 643-672, 813, 825`):**
     - Hoy el bloque (`línea 646`) se titula `Arqueo Medios Electrónicos + Recaudo Cartera`, solo se renderiza si `abonos > 0`, y los inputs `Vouchers Datáfono ($)` / `Transferencias ($)` prellenan `resumenDia.totalDatafono` / `totalTransferencia` (ignorando abonos electrónicos que `rpc_calcular_cierre_caja` sí suma en `v_datafono_esp` y `v_transf_esp`).
     - **Solución:** mostrar siempre el bloque titulado únicamente **`ARQUEO MEDIOS ELECTRÓNICOS`**, discriminando para **Datáfono** y **Transferencia**: `Ventas`, `Abonos` y `Total Esperado`, alineando el prellenado de conteo con `datafonoEsperado` y `transferenciaEsperada`.
  4. **Saturación visual repetida:** la franja superior de 7 KPIs (`líneas 578-617`) repite los mismos montos que Columna 2 (`Totalizado por Medio de Pago`, `líneas 871-898`, y `Servicio Voluntario / Propinas`, `líneas 966-1014`). Se compactará la franja superior a 4 KPIs maestros (`Total Vendido Turno`, `Efectivo Esperado en Cajón`, `Medios Electrónicos Esperados`, `Crédito / Recaudo Cartera`).

---

## 2. Decisiones de Diseño y Dudas Acotadas (Máximo 3, con Default Sensato)

1. **Atajos de teclado para `CARTERA` y `CLIENTES`:**
   - **Default aplicado:** **`Shift+F5`** para **`CARTERA`** (par natural de `F5 Ventas`, contiguo a `Shift+F4 Corte`) y **`Shift+F9`** para **`CLIENTES`** (par natural de `F9 CRM`). Ambos están 100% libres en `usePosKeyboardNavigation.ts` y se mostrarán con badge `.eliana-kbd` en la barra superior del shell.
2. **Enrutamiento de `PRECUENTA`, `ORDEN DE DESPACHO` y `RECIBO DE CAJA` en `Impresiones_POS/<YYYY-MM-DD>/`:**
   - **Default aplicado:** Cinco subcarpetas operativas estándar:
     - `Comprobantes_de_Pago`: `COMPROBANTE DE PAGO`, `COPIA COMPROBANTE DE PAGO`, `VALE DE CONSUMO INTERNO`, `TICKET CANCELADO`.
     - `Abonos`: `COMPROBANTE DE ABONO CARTERA` y sus reimpresiones.
     - `Precuentas`: `PRECUENTA` y `ORDEN DE DESPACHO` (contraentrega previo al recaudo definitivo).
     - `Comandas`: `COMANDA`, `COMANDA COCINA/BARRA`, `ANULACIÓN DE COMANDA`.
     - `Cierres_y_Tickets`: Cortes `X`/`Z`, `COPIA CIERRE`, `INFORME/TIRA/REPORTE DE VENTAS`, `SALIDA DE EFECTIVO` / `RECIBO DE CAJA` (`F8`), `APERTURA MANUAL DE CAJÓN` y `PRUEBA DE IMPRESION`.
3. **Flujo de retorno a `F12 Cobrar` tras pulsar `+ Crear Cliente` en venta a crédito:**
   - **Default aplicado:** Estado efímero `pendingCheckoutReturnDraft` en `PosAppShell.tsx` (`{ ordenId, metodoPago: 'CREDITO' | 'MIXTO', mixtoEfectivo, mixtoDatafono, mixtoTransferencia, mixtoCredito, descuentoValor, propinaValor }`). Al pulsar `+ Crear Cliente` desde `F12`, se cierra el modal sin perder el ticket, cambia `vistaActiva` a `'CLIENTES'` con el formulario corto enfocado (prellenando el texto/teléfono que el cajero había escrito en el buscador) y un banner *"Creando cliente para continuar cobro de Ticket #..."*; al guardar el cliente (online u offline), vuelve automáticamente a `'VENTAS'` y reabre `F12 Cobrar` con el nuevo `PosCliente` seleccionado.

---

## 3. Plan de Trabajo Atómico para Helium Medium (`WP-F4-01` a `WP-F4-08`)

### `WP-F4-01` — Blindaje de Turno Único `ABIERTA` por Caja, Consolidado Día y Bitácora Cronológica
- **Dependencias:** Ninguna (Prioridad #1 de integridad financiera).
- **Archivos exactos:**
  - `supabase/migrations/20261221010000_f4_unique_open_shift_and_caja_id.sql` (nuevo)
  - `app/api/pos/route.ts`
  - `src-tauri/src/main.rs`
  - `lib/dateUtils.ts`
  - `components/pos/PosCashCutView.tsx`
  - `components/pos/PosAppShell.tsx`
  - `__tests__/posShiftIntegrityF4.test.ts` (nuevo)
- **Fuera de alcance:** No tocar cálculo tributario (`impoconsumoCalculator`), RBAC ni protocolo de sincronización `WP-OFF-01..07` fuera del reconciliador de sesiones.
- **Pasos exactos:**
  1. **SQL (`supabase/migrations/20261221010000_f4_unique_open_shift_and_caja_id.sql`):**
     - Hacer backfill idempotente de `libro_caja_sesiones.caja_id` cruzando `LOWER(TRIM(libro_caja_sesiones.caja_nombre)) = LOWER(TRIM(pos_cajas.nombre))`.
     - Sanear turnos huérfanos en `estado = 'ABIERTA'`: (a) filas que ya tienen `hora_cierre IS NOT NULL` pasan a `'CERRADA'`; (b) si una misma caja (`COALESCE(caja_id::text, LOWER(TRIM(caja_nombre)))`) tiene >1 fila `ABIERTA` o filas `ABIERTA` de fechas anteriores sin movimientos activos frente a una más reciente, conservar únicamente la sesión `ABIERTA` más reciente por caja (o cerrar huérfanas de días pasados con `observaciones_cierre = '[AUTO-CIERRE AUDITORIA F4: TURNO HUERFANO]'` y `hora_cierre = NOW()`).
     - Crear índice único parcial:
       ```sql
       CREATE UNIQUE INDEX IF NOT EXISTS idx_libro_caja_sesiones_unica_abierta
       ON public.libro_caja_sesiones ((COALESCE(caja_id::text, LOWER(TRIM(caja_nombre)))))
       WHERE estado = 'ABIERTA';
       ```
  2. **API (`app/api/pos/route.ts`):**
     - En `ABRIR_TURNO_CAJA`: buscar cualquier sesión `estado = 'ABIERTA'` para `caja_id` / `caja_nombre` **sin restringir solo a `fecha = todayStr`**. Si ya existe una sesión `ABIERTA` del mismo día, retornarla idempotentemente (reconciliando `sesion_id` si vino de outbox offline); si existe una huérfana de fecha anterior y viene `forzar_cierre_previo` o reconciliación, bloquear con mensaje claro o exigir cierre previo.
     - Poblar siempre `caja_id: targetCajaRow?.id || null` en `insertSesionPayload`, calcular `nextTurno` filtrando exclusivamente `sesionesCaja` del día, y sanitizar `body.hora_apertura` para aceptar solo ISO-8601 válido (si llega `"HH:MM"` legado de outbox, convertirlo a ISO `America/Bogota` antes del `INSERT`).
     - En `GET /api/pos` (`matchesActiveScope`, `route.ts:535-541`): cuando hay `activeSesionId`, exigir coincidencia estricta `row.sesion_caja_id === activeSesionId` (o `row.sesion_id === activeSesionId`) sin mezclar movimientos con `sesion_caja_id = null` de turnos previos cerrados.
  3. **Rust `LanStore` (`src-tauri/src/main.rs`):**
     - En `apply_abrir_turno_on_root`: verificar primero si ya existe en `root["sesiones"]` una sesión `ABIERTA` para `req_caja_nombre` / `caja_id`. Si existe con distinto ID y fecha actual, reutilizarla en vez de crear un segundo turno `ABIERTA`; guardar `hora_apertura` siempre en **ISO-8601 UTC/Bogotá** (nunca `"HH:MM"`), reiniciar `root["flujoEfectivoDetallado"]` para el nuevo `sesion_caja_id` y recalcular `sesionesHoy` + `consolidadoDia`.
     - Crear helper puro `recompute_consolidado_and_flujo_on_root(root, active_caja_nombre)` e invocarlo al final de `ABRIR_TURNO_CAJA`, `FACTURAR_ORDEN`, `MOVIMIENTO_EFECTIVO_CAJA`, `REGISTRAR_ABONO_CREDITO`, `ANULAR_ORDEN`, `DEVOLVER_*`, `CIERRE_*` y `apply_pending_overlay`:
       - Reconstruye `sesionesHoy` actualizando `total_vendido`, `total_efectivo`, `total_datafono`, `total_transferencia`, `total_credito` de cada turno con las órdenes `FACTURADA` de hoy.
       - Recalcula `consolidadoDia` sumando todas las órdenes `FACTURADA` y abonos de todas las cajas en la fecha operativa actual.
       - Reconstruye `flujoEfectivoDetallado` del turno activo ordenando cronológicamente `APERTURA` (`base_inicial`) + ventas en efectivo (`FACTURAR_ORDEN` con `sesion_caja_id == active_id`) + entradas/salidas (`MOVIMIENTO_EFECTIVO_CAJA`) + abonos en efectivo (`REGISTRAR_ABONO_CREDITO`) + devoluciones en efectivo, calculando `efectivo_en_caja` como suma acumulada estricta a partir de `base_inicial`.
  4. **TS / UI (`lib/dateUtils.ts`, `PosCashCutView.tsx`, `PosAppShell.tsx`):**
     - En `formatColombiaTime` (`lib/dateUtils.ts:25-36`): soportar fallback seguro si recibe cadena `"HH:MM"` o `"HH:MM:SS"` legada en caché local para que nunca retorne `""`.
     - En `PosCashCutView.tsx:1182-1231`: filtrar defensivamente `flujoEfectivoDetallado` al `sesionActiva.id` y recalcular en memoria el saldo corrido si detecta desalineación offline, evitando saltos visuales.
     - En `PosAppShell.tsx`: derivar `consolidadoDia` reactivamente en modo offline/LAN si el snapshot local cambia.
- **Tests obligatorios:** `npx tsc --noEmit`, `npm run test:unit`, `cargo test` (incluyendo test en Rust de `ABRIR_TURNO_CAJA` duplicado + `FACTURAR_ORDEN` + `MOVIMIENTO_EFECTIVO_CAJA` verificando 1 solo turno `ABIERTA`, `consolidadoDia` exacto y bitácora monotónica).

---

### `WP-F4-02` — Regla Global de Propina / Servicio Voluntario `0%` (`$0`) por Defecto + Botón `10%` Neutro
- **Dependencias:** Ninguna.
- **Archivos exactos:**
  - `components/pos/PosCheckoutModal.tsx`
  - `lib/posConfig.ts`
  - `lib/posHardwareBridge.ts`
  - `hooks/pos/usePosOrderMutations.ts`
  - `components/comandero/ComanderoMobileApp.tsx`
  - `src-tauri/src/main.rs`
  - `__tests__/posZeroDefaultTipF4.test.ts` (nuevo)
- **Fuera de alcance:** No eliminar la capacidad del cajero de elegir explícitamente `5%`, `10%` o propina manual en `VENTA_ORDEN`.
- **Pasos exactos:**
  1. En `components/pos/PosCheckoutModal.tsx`:
     - Asegurar que `propinaValor` inicie siempre en `0` al abrir/cambiar de orden (`useEffect` sobre `orden?.id`), ignorando cualquier sugerencia automática si `orden.propina` no fue establecida explícitamente.
     - En `líneas 1950-1972`, alinear el orden visual de botones con la navegación por teclado `[0, 0.05, 0.1]` (`0%`, `5%`, `10%`) y **eliminar el estilo especial azul `bg-blue-100/80 border-blue-300 text-blue-900` de `10%`**, dejando `5%` y `10%` con estilo neutro idéntico (`bg-white hover:bg-zinc-100 border-zinc-300 text-zinc-700`) cuando no estén activos, resaltando únicamente la opción seleccionada (`0%` por defecto).
  2. En `lib/posConfig.ts:165, 241` y `lib/posHardwareBridge.ts:352-375`:
     - Cambiar `DEFAULT_CONFIG_IMPRESION.porcentajePropinaSugerida` a **`0`** para que ninguna `PRECUENTA` ni orden pre-calcule servicio voluntario sugerido del `10%` por defecto.
  3. Auditar y blindar `propina: 0` por defecto en creación/importación de órdenes en `usePosOrderMutations.ts`, `ComanderoMobileApp.tsx` y `LanStore` (`src-tauri/src/main.rs`).
- **Tests obligatorios:** `npx tsc --noEmit`, `npm run test:unit`, `cargo test`.

---

### `WP-F4-03` — Reorganización de Subcarpetas de Tirillas en `Impresiones_POS/<YYYY-MM-DD>/`
- **Dependencias:** Ninguna.
- **Archivos exactos:**
  - `lib/posHardwareBridge.ts`
  - `src-tauri/src/main.rs`
  - `__tests__/posPrintFoldersF4.test.ts` (nuevo)
- **Fuera de alcance:** No alterar comandos ESC/POS binarios ni el protocolo WinSpool RAW (`winspool_native.rs`).
- **Pasos exactos:**
  1. Actualizar `PrintablePdfCategory` en `lib/posHardwareBridge.ts:601-606` a:
     ```ts
     export type PrintablePdfCategory =
       | 'Comprobantes_de_Pago'
       | 'Abonos'
       | 'Cierres_y_Tickets'
       | 'Comandas'
       | 'Precuentas';
     ```
  2. Reescribir `inferPdfCategoryFromTitle(tituloDocumento)` y todos los llamados explícitos a `archivePrintablePdfDocument` (`líneas 608-623, 1929, 2045, 2071`):
     - `ABONO` / `COMPROBANTE DE ABONO CARTERA` → **`Abonos`**.
     - `COMPROBANTE DE PAGO` / `FACTURA` / `DOCUMENTO EQUIVALENTE` / `CONSUMO INTERNO` / `TICKET CANCELADO` → **`Comprobantes_de_Pago`**.
     - `PRECUENTA` / `PREFACTURA` / `ORDEN DE DESPACHO` → **`Precuentas`**.
     - `COMANDA` (incluyendo `ANULACIÓN DE COMANDA` y `COMANDA REMOTA`) → **`Comandas`**.
     - Cortes `X`/`Z`, `CIERRE`, `INFORME/TIRA/REPORTE DE VENTAS`, `SALIDA DE EFECTIVO`, `RECIBO DE CAJA`, `APERTURA MANUAL`, `PRUEBA` → **`Cierres_y_Tickets`**.
  3. Agregar test unitario en Rust (`src-tauri/src/main.rs`) validando `sanitize_fs_segment` para las 5 categorías y test unitario en Vitest cubriendo todos los títulos de tirillas del POS.
- **Tests obligatorios:** `npx tsc --noEmit`, `npm run test:unit`, `cargo test`.

---

### `WP-F4-04` — Capa de Datos Offline-First de Clientes (`SQL` + `API /api/pos` + `SQLite` + `LanStore :4545`)
- **Dependencias:** `WP-F4-01`.
- **Archivos exactos:**
  - `supabase/migrations/20261221020000_f4_pos_clientes_cartera_link.sql` (nuevo)
  - `app/api/pos/route.ts`
  - `app/api/admin-pos/clientes/route.ts`
  - `src-tauri/src/local_db.rs`
  - `src-tauri/src/main.rs`
  - `components/pos/types.ts`
  - `lib/posClientesUtils.ts` (nuevo — helpers puros sin `next/*`: normalización de teléfono, validación de duplicados, búsqueda por nombre/teléfono)
  - `__tests__/posClientesDataLayerF4.test.ts` (nuevo)
- **Fuera de alcance:** No romper sincronización `crm_clientes` existente ni pedidos `CRM`.
- **Pasos exactos:**
  1. **Migración SQL aditiva (`20261221020000_f4_pos_clientes_cartera_link.sql`):**
     - Agregar `cliente_id UUID REFERENCES public.pos_clientes(id)` a `public.pos_creditos_movimientos` y `public.pos_ordenes` + índices `idx_pos_creditos_mov_cliente_id` e `idx_pos_ordenes_cliente_id`.
     - **Backfill sin pérdida:**
       - Enlazar por `telefono_normalizado` (>=7 dígitos) o `LOWER(TRIM(nombre))` los registros existentes en `pos_creditos_movimientos`, `pos_ordenes` (con crédito/domicilio) y `crm_clientes` hacia `pos_clientes`.
       - Para deudores históricos en `pos_creditos_movimientos` que no existan aún en `pos_clientes` (ej. `"Arturo"`, `$59.500`, sin teléfono), insertar automáticamente su ficha en `pos_clientes` (`activo = true`, `etiqueta = 'CARTERA_MIGRADO'`, `notas = 'Migrado automáticamente desde cartera histórica'`) y poblar `pos_creditos_movimientos.cliente_id`, garantizando 0 pérdida de saldos.
     - Actualizar `rpc_saldos_creditos_clientes` para agrupar prioritariamente por `cliente_id` (con fallback a llave normalizada), retornar `cliente_id`, `cliente_nombre`, `cliente_telefono`, `cliente_direccion`, `saldo`, `ultimo_movimiento` y soportar consulta de clientes en **`Paz y salvo`** (sin amputarlos a los 30 días).
  2. **API POS (`app/api/pos/route.ts` y `app/api/admin-pos/clientes/route.ts`):**
     - En `GET /api/pos`: retornar `clientes` desde `pos_clientes` incluyendo `id, nombre, telefono, telefono_normalizado, direccion, barrio, notas, activo, total_pedidos, total_comprado, ultima_compra_at, updated_at` (tanto activos como inactivos recientes para gestión completa en el shell).
     - Soportar en `POST /api/pos` y en `SYNC_OUTBOX_BATCH` las acciones `CREAR_CLIENTE_POS`, `ACTUALIZAR_CLIENTE_POS` y `ELIMINAR_CLIENTE_POS` (habilitadas para cajeros operativos y admin; bloqueadas para `COMANDERO`):
       - Validar `nombre` obligatorio (`>= 2` caracteres) y `telefono` obligatorio (`telefono_normalizado` `>= 7` dígitos).
       - Validar unicidad por `telefono_normalizado` retornando error claro `DUPLICATE_PHONE` con el nombre del cliente existente (o reconciliación idempotente por `id` en reintentos outbox).
       - En `ELIMINAR_CLIENTE_POS` / desactivación: consultar saldo pendiente en `pos_creditos_movimientos`; **si `saldo > 0`, rechazar con `409 Conflict` (`"No se puede eliminar ni desactivar un cliente con saldo pendiente en cartera"`).** Si tiene historial pagado (`saldo == 0`), aplicar soft-delete (`activo = false`) preservando trazabilidad contable; si no tiene movimientos, permitir eliminación limpia.
     - Alinear `app/api/admin-pos/clientes/route.ts` con las mismas validaciones (`telefono_normalizado` en `PUT` y bloqueo por saldo en `DELETE`).
  3. **SQLite + Rust `LanStore` (`src-tauri/src/local_db.rs` y `src-tauri/src/main.rs`):**
     - Crear tabla `local_clientes` en `eliana_pos_local.db` sincronizada con el snapshot y outbox.
     - Implementar en `LanStore` (`apply_and_queue_action` + `apply_pending_overlay`) las mutaciones `CREAR_CLIENTE_POS`, `ACTUALIZAR_CLIENTE_POS` y `ELIMINAR_CLIENTE_POS`: validación local de teléfono duplicado en `root["clientes"]`, bloqueo de eliminación si el cliente tiene `saldo > 0` en `root["creditosClientes"]`, actualización inmediata del snapshot en memoria/SQLite y encolado en `pendingOps` para sincronización automática al reconectar.
- **Tests obligatorios:** `npx tsc --noEmit`, `npm run test:unit`, `cargo test`.

---

### `WP-F4-05` — Módulo `Gestionar Clientes` Integrado en el Shell del POS (NO Modal)
- **Dependencias:** `WP-F4-04`.
- **Archivos exactos:**
  - `components/pos/PosClientsModuleView.tsx` (nuevo)
  - `components/pos/PosAppShell.tsx`
  - `components/pos/PosAssignClientModal.tsx`
  - `hooks/pos/usePosKeyboardNavigation.ts`
  - `__tests__/posClientsModuleF4.test.ts` (nuevo)
- **Fuera de alcance:** No crear modales paralelos para alta/edición de clientes.
- **Pasos exactos:**
  1. Crear `components/pos/PosClientsModuleView.tsx` integrado como vista completa del shell (`vistaActiva === 'CLIENTES'`, **cero modales**):
     - **Layout 2 paneles con scroll controlado (`flex-1 min-h-0 overflow-hidden` + hijos `flex-1 min-h-0 overflow-y-auto`):**
       - **Panel Izquierdo / Superior fijo — Formulario Corto Integrado:** campos obligatorios **`Nombre *`** y **`Teléfono *`**, campos opcionales **`Dirección / Domicilio`** y **`Notas / Referencia`**. Validación instantánea de duplicados sobre `telefono_normalizado` contra `clientes` locales mostrando alerta en vivo si el teléfono ya pertenece a otro cliente. Soporta modo *Crear* y modo *Editar* en el mismo panel inline + `Ctrl+Enter` / `Enter` para guardar rápido.
       - **Panel Derecho — Directorio Completo:** buscador instantáneo por nombre o teléfono, filtro (`Activos` / `Con Saldo en Cartera` / `Inactivos` / `Todos`), badge de saldo pendiente en cartera por cliente, acciones inline **`Editar`**, **`Usar en Ticket / Cobro`** y **`Desactivar / Eliminar`** (botón bloqueado con tooltip explícito cuando `saldoCartera > 0`).
  2. Integrar pestaña **`CLIENTES`** en la barra superior de `PosAppShell.tsx` con badge de atajo **`Shift+F9`** y registrar `Shift+F9` en `hooks/pos/usePosKeyboardNavigation.ts`.
  3. Implementar en `PosAppShell.tsx` el flujo **`pendingCheckoutReturnDraft`** (Decisión de Diseño #3) para que al venir desde `F12 Cobrar` (o desde `CARTERA`), guardar el nuevo cliente retorne automáticamente a la vista origen con el cliente recién creado ya seleccionado.
  4. Alinear `PosAssignClientModal.tsx` (`Alt+C` en ticket) para leer prioritariamente del arreglo local offline-first `clientes` (`pos_clientes`) y usar el formulario del módulo `CLIENTES` cuando se pulse crear nuevo cliente.
- **Tests obligatorios:** `npx tsc --noEmit`, `npm run test:unit`, `cargo test`.

---

### `WP-F4-06` — Input Inteligente Obligatorio y Regla Antifraude Estricta para Créditos en `F12 Cobrar`
- **Dependencias:** `WP-F4-04`, `WP-F4-05`.
- **Archivos exactos:**
  - `supabase/migrations/20261221030000_f4_strict_credit_client_rpc.sql` (nuevo)
  - `components/pos/PosCheckoutModal.tsx`
  - `components/pos/PosAppShell.tsx`
  - `hooks/pos/usePosOrderMutations.ts`
  - `app/api/pos/route.ts`
  - `src-tauri/src/main.rs`
  - `__tests__/posStrictCreditValidationF4.test.ts` (nuevo)
- **Fuera de alcance:** No exigir cliente obligatorio en ventas de contado (`EFECTIVO`, `DATAFONO`, `TRANSFERENCIA`, `CONSUMO_INTERNO`).
- **Pasos exactos:**
  1. **Frontend (`PosCheckoutModal.tsx`):**
     - Reemplazar el `<input list="clientes-credito-list-modal">` (`líneas 2285-2337`) por un **Combobox Inteligente** alimentado por `clientes` (`PosCliente[]` activos):
       - Búsqueda simultánea por **nombre** o **teléfono** (normalizado).
       - Navegable con teclado (`ArrowDown`, `ArrowUp`, `Enter`, `Escape`) y mouse, mostrando nombre, teléfono, dirección y saldo actual en cartera si tiene.
       - Estado explícito `selectedCreditoClienteId: string | null`. Si el usuario edita el texto sin seleccionar una ficha válida, `selectedCreditoClienteId` pasa a `null` y el botón **`Confirmar Cobro` queda bloqueado** con indicador visual claro: *"Selecciona un cliente registrado para habilitar crédito"*.
       - Botón directo **`+ Crear Cliente`** integrado en el mismo bloque (y como opción final del desplegable cuando no hay coincidencias), que invoca `onNavigateCreateClientForCheckout(draft)` llevando al formulario corto de `Gestionar Clientes` y retornando automáticamente al cobro con el nuevo cliente seleccionado.
  2. **Backend Rust `LanStore` (`src-tauri/src/main.rs:5480-5510`), API (`app/api/pos/route.ts`) y SQL (`rpc_facturar_orden` en `20261221030000_f4_strict_credit_client_rpc.sql`):**
     - **Regla antifraude en las 3 capas:** cuando `metodo_pago === 'CREDITO'` o `(metodo_pago === 'MIXTO' && monto_credito > 0)`:
       - Exigir `cliente_id` válido correspondiente a un registro existente y `activo = true` en `pos_clientes` (en `LanStore`, validar contra `root["clientes"]`).
       - Rechazar cualquier intento con texto libre sin `cliente_id` registrado (`400 Bad Request` en API/LanStore y `RAISE EXCEPTION` en `rpc_facturar_orden`).
       - Persistir `cliente_id`, `cliente_nombre` y `cliente_telefono` canónicos de `pos_clientes` tanto en `pos_ordenes` como en `pos_creditos_movimientos`.
- **Tests obligatorios:** `npx tsc --noEmit`, `npm run test:unit`, `cargo test` (probando rechazo de crédito con texto libre en TS y Rust, y éxito con `cliente_id` creado offline).

---

### `WP-F4-07` — Mejoras Integrales a `CARTERA` + Unificación de `Registrar Abono` sobre Modal `F12` + Tirilla en `Abonos`
- **Dependencias:** `WP-F4-03`, `WP-F4-04`, `WP-F4-05`.
- **Archivos exactos:**
  - `components/pos/PosCreditsPortfolioView.tsx`
  - `components/pos/PosCheckoutModal.tsx`
  - `components/pos/PosAppShell.tsx`
  - `hooks/pos/usePosKeyboardNavigation.ts`
  - `app/api/pos/route.ts`
  - `src-tauri/src/main.rs`
  - `__tests__/posCarteraAndUnifiedAbonoF4.test.ts` (nuevo)
- **Fuera de alcance:** No modificar asientos históricos ya cerrados; mantener compatibilidad con abonos FIFO globales y abonos a ticket específico.
- **Pasos exactos:**
  1. **Shortcut y Cabecera en `PosAppShell.tsx` + `usePosKeyboardNavigation.ts`:**
     - Asignar shortcut **`Shift+F5`** a la pestaña `CARTERA` y mostrar badge `.eliana-kbd` `Shift+F5` en el botón superior.
  2. **Mejoras en `components/pos/PosCreditsPortfolioView.tsx`:**
     - Agregar botón **`+ Crear Cliente`** en la cabecera de `CARTERA` que lleve directo al formulario corto de `CLIENTES`.
     - Incorporar barra de filtros prácticos:
       - Estado: **`Con saldo pendiente`** (default) / **`Paz y salvo`** / **`Todos`**.
       - Buscador unificado por **nombre**, **teléfono** o **`consecutivo` de ticket** (`POS-...`).
       - Filtro de período/fecha de movimientos (`Turno actual`, `Hoy`, `Últimos 30 días`, `Rango de fechas`, `Todos`).
     - Agregar franja **Resumen de Recaudo Total**: `Total Cartera Pendiente` + `Total Recaudado` (en el alcance filtrado) discriminado explícitamente en **Efectivo**, **Datáfono** y **Transferencia**.
     - **Blindaje de Scroll (`Regla estricta de Layout y Scroll`):** cambiar el contenedor de 2 paneles a `flex-1 min-h-0 flex flex-col md:grid md:grid-cols-12 overflow-hidden`, garantizar `min-h-0 overflow-y-auto` independiente en columna izquierda (clientes) y columna derecha (tickets), y envolver tanto **`Insumos Consumidos`** como **`Historial de Abonos Aplicados`** en contenedores con `max-h-48 overflow-y-auto pr-1` y contador de registros para evitar tarjetas gigantes.
  3. **Unificación real de `Registrar Abono` sobre el motor principal `F12` (`PosCheckoutModal.tsx`):**
     - Eliminar la UI divergente de `PosAbonoCheckoutInner` y renderizar `checkoutMode="ABONO_CARTERA"` sobre el **mismo layout centrado `max-w-2xl` del modal `F12`**:
       - Cabecera identificando cliente, ticket (o FIFO general) y `Saldo Pendiente`.
       - Input editable **`Monto a Abonar ($)`** (`1 <= monto <= abonoSaldoRestante`, con botones rápidos `Saldo Total` / `50%`).
       - **Misma grilla de medios permitidos (`EFECTIVO`, `DATÁFONO`, `TRANSF.`, `MIXTO`)**, ocultando y bloqueando por completo `CRÉDITO`, `CONSUMO`, Propina (`$0`) y Descuento (`$0`).
       - **Mismo bloque de Efectivo y Mixto del `F12`:** input `Dinero entregado ($)`, banner grande de `Devuelta / Cambio a entregar`, grilla 4 columnas de billetes (`Exacto`, `$2.000` .. `$200.000`) 100% navegable con flechas y `ESPACIO` / `Enter`, cálculo automático del faltante en efectivo para `MIXTO`, y confirmación `Ctrl+Enter` / doble paso con apertura automática de cajón RJ11 cuando `efectivo > 0`.
  4. **Tirilla obligatoria `COMPROBANTE DE ABONO CARTERA` (online + offline):**
     - Garantizar en `PosAppShell.tsx` (`handleRegistrarAbonoCartera`) que todo abono confirmado dispare `printThermalTicket` con título `'COMPROBANTE DE ABONO CARTERA'`, quedando impreso y archivado automáticamente en `Escritorio/Impresiones_POS/<YYYY-MM-DD>/Abonos/` tanto online como offline, y propagando `cliente_id` en `REGISTRAR_ABONO_CREDITO` (`route.ts` y `main.rs`).
- **Tests obligatorios:** `npx tsc --noEmit`, `npm run test:unit`, `cargo test`.

---

### `WP-F4-08` — Rediseño Limpio de `Corte y Cuadre de Caja` + Verificación Final de 6 Builds y `PROJECT_CONTEXT.md`
- **Dependencias:** `WP-F4-01` a `WP-F4-07`.
- **Archivos exactos:**
  - `components/pos/PosCashCutView.tsx`
  - `docs/PROJECT_CONTEXT.md`
  - `__tests__/posCashCutCleanUiF4.test.ts` (nuevo)
- **Fuera de alcance:** No alterar la fórmula contable de `rpc_calcular_cierre_caja` ni el formato de tirilla térmica de Cierre X/Z.
- **Pasos exactos:**
  1. **Simplificación y limpieza visual en `components/pos/PosCashCutView.tsx`:**
     - **Eliminar por completo** la tarjeta/tabla **`Ventas por Departamento (Turno)`** (`líneas 900-934`).
     - **Eliminar la duplicación de cards DIAN:** quitar la card `Discriminación DIAN · Impoconsumo (8% — Form. 310)` de la Columna 1 (`líneas 673-697`) y conservar **una única tarjeta fiscal DIAN consolidada y limpia** en la Columna 2.
     - **Rediseñar `ARQUEO MEDIOS ELECTRÓNICOS` (`líneas 643-672`):**
       - Título limpio: **`ARQUEO MEDIOS ELECTRÓNICOS`** (eliminar `+ RECAUDO CARTERA`).
       - Mostrar siempre dos sub-bloques claros (**Datáfono** y **Transferencia**), cada uno discriminando explícitamente: **`Ventas`**, **`Abonos`** y **`Total Esperado`**.
       - Alinear el valor inicial sugerido de los inputs `Vouchers Datáfono ($)` y `Transferencias ($)` con `datafonoEsperado` (`ventas + abonos`) y `transferenciaEsperada` (`ventas + abonos`) para eliminar descuadres artificiales cuando hubo abonos electrónicos.
     - **Reducir saturación visual general:**
       - Compactar la franja superior de 7 KPIs repetidos a **4 KPIs operativos de alto contraste** (`Total Vendido Turno`, `Efectivo Esperado en Cajón`, `Medios Electrónicos Esperados`, `Recaudo Cartera / Crédito`).
       - Ocultar o colapsar en una línea discreta los bloques secundarios en `$0` (Propinas `$0`, Consumos Internos `$0`) para que la cajera enfoque la vista en Efectivo + Vouchers + Transferencias + Botones de Cierre X/Z, manteniendo `flex-1 min-h-0 overflow-y-auto` limpio en toda la vista.
  2. **Suite final obligatoria de 6 verificaciones y cierre documental:**
     - Verificar **cero imports `next/*`** en `lib/*`, `hooks/pos/*`, `components/pos/*` y `components/comandero/*`.
     - Ejecutar:
       1. `npx tsc --noEmit`
       2. `npm run test:unit`
       3. `cargo test --manifest-path src-tauri/Cargo.toml`
       4. `npm run build` (Next.js Web/Cloud)
       5. `npx vite build --config vite.desktop.config.ts` (Desktop POS Shell)
       6. `npx vite build --config vite.comandero.config.ts` (Comandero Mobile PWA/Tauri)
     - Actualizar `docs/PROJECT_CONTEXT.md` (< 350 líneas) registrando los nuevos invariantes de Fase 4.
- **Tests obligatorios:** Suite completa de 6 builds/tests arriba listada en verde.

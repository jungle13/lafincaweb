# AUDITORÍA FORENSE Y PLAN QUIRÚRGICO — FIX `401 NO AUTORIZADO` EN `/admin-pos` + RESOLUCIÓN DE TURNO PREVIO ABIERTO

> **Proyecto:** ELIANA POS / La Finca  
> **Arquitectura:** Carbon (Auditoría Forense) → Helium Medium (Ejecución Quirúrgica)  
> **Referencia base:** `docs/PROJECT_CONTEXT.md`  
> **Invariantes estrictos:**
> - **Cero migraciones SQL nuevas** (se preserva intacto `idx_libro_caja_sesiones_unica_abierta`).
> - **Cero imports `next/*`** en `lib/*`, `hooks/pos/*`, `components/pos/*`, `components/comandero/*` y `components/admin-pos/*`.
> - **Cero exports no-HTTP** en archivos `app/api/**/route.ts`.
> - **Tests siempre en `tests/`** (prohibido `__tests__/`).

---

## 1. Diagnóstico Forense Exacto (`archivo:línea`)

### 1.1 Causa raíz exacta del `401 No autorizado` en `/admin-pos`, `PosCategoriasManagerPanel`, `AdminUsuariosPersonalPanel` y `AdminClientesPanel`

La discrepancia observada en prueba real —donde las pestañas de `/admin-pos` sí cargan conteos reales (`CAJAS (8)`, `USUARIOS Y ROLES (17)`, `ZONAS (1) Y MESAS (40)`, `CLIENTES (8)`, `CATEGORÍAS (7)`) pero los paneles hijos fallan inmediatamente con `401 No autorizado`— proviene de **tres defectos acoplados** entre `posFetch`, `middleware.ts` y los route handlers:

1. **Secuestro de origen en ventanas WebView2 Suite de Tauri (`lib/posApiClient.ts:112-121` + `src-tauri/tauri.conf.json:13` + `src-tauri/src/main.rs:10164-10208`):**
   - `src-tauri/tauri.conf.json:13` define `"withGlobalTauri": true`. Cuando el usuario `@admin` abre **Administración POS** desde el Hub Desktop (`pos-desktop/main.tsx:404-415` → `open_suite_module_window` en `src-tauri/src/main.rs:10194`), Tauri abre una ventana WebView2 (`suite_admin_pos`) sobre el origen Next.js (`http://localhost:3000` / IP LAN / `https://lafincaweb.vercel.app`) tras pasar por `app/api/auth/sso/route.ts:29-37` (que planta la cookie `HttpOnly` `la_finca_token` en ese origen, **pero no escribe `localStorage` en ese origen**).
   - Dentro de esa ventana `suite_admin_pos`, `isTauriDesktop()` (`lib/posHardwareBridge.ts:116-120`) devuelve **`true`** porque `window.__TAURI_INTERNALS__` está inyectado globalmente.
   - `app/admin-pos/page.tsx:114-120` usa `fetch('/api/...')` relativo plano: el navegador/WebView2 golpea el **mismo origen** actual enviando la cookie `la_finca_token` y obtiene `200 OK` en los 5 endpoints, poblando los conteos de las pestañas.
   - En cambio, `components/admin-pos/PosCategoriasManagerPanel.tsx:75`, `components/admin-pos/AdminUsuariosPersonalPanel.tsx:122` y `components/admin-pos/AdminClientesPanel.tsx:85` usan **`posFetch('/api/...')`** (`lib/posApiClient.ts:1058-1138`).
   - `posFetch` invoca `getApiBaseUrl()` (`lib/posApiClient.ts:112-121`), el cual ve `isTauriDesktop() === true`, lee `localStorage.getItem('eliana_pos_server_url')` en el `localStorage` particionado de esa ventana (donde vale `null`, pues solo existe en `http://tauri.localhost`), **ignora `window.location.origin`** y devuelve `DEFAULT_CLOUD_ORIGIN` (`'https://lafincaweb.vercel.app'`).
   - Además, `posFetch` (`lib/posApiClient.ts:1105-1109`) no especifica `credentials: 'include'` (ni `'same-origin'`) y en ese origen `getStoredDesktopToken()` (`eliana_desktop_auth_token_v1`) es `null`. La petición sale sin cookie y sin `Bearer` válido (o cae al proxy Rust `desktop_http_proxy` en `lib/posApiClient.ts:1119-1135`, que no tiene el cookie jar del WebView2), por lo que **`middleware.ts:271-277` (`unauthorizedResponse` en `middleware.ts:46-56`) responde HTTP `401` con el texto literal exacto `{ error: "No autorizado", code: "AUTH_REQUIRED" }`**.

2. **Cortocircuito `bearer || cookieToken` e inyección indebida de `eliana_dt_*` en Web y Desktop (`lib/posApiClient.ts:1085-1088` + `context/AuthContext.tsx:113-145` + `app/api/**`):**
   - En Web, `context/AuthContext.tsx:115-139` autentica contra `/api/auth/login` (que fija cookie `la_finca_token`), pero **nunca sincroniza ni limpia `DESKTOP_TOKEN_KEY` (`eliana_desktop_auth_token_v1`)**.
   - Si en el mismo navegador/origen se vinculó `/pos` o `/comandero` (o quedó un `DESKTOP_TOKEN_KEY` expirado), `posFetch` (`lib/posApiClient.ts:1085-1088`) ejecuta:
     `const token = getStoredDesktopToken() || getDeviceTokenFromBinding();`
     inyectando `Authorization: Bearer eliana_dt_...` (token de dispositivo, no JWT de usuario) o un JWT viejo encima de una sesión Web cuya cookie `la_finca_token` sí es válida.
   - Mientras `middleware.ts:114-122` prioriza `cookie` antes que `Bearer`, cuatro rutas administrativas evalúan **`Bearer` primero con cortocircuito lógico `||`** sin validar si `Bearer` es un JWT válido antes de descartar la cookie:
     - `app/api/operarios/route.ts:44`: `const token = bearer || cookieToken || elianaHeader;`
     - `app/api/admin-pos/categorias/route.ts:35`: `verifyAuthToken(bearerToken || cookieToken)`
     - `app/api/admin-pos/clientes/route.ts:44`: `verifyAuthToken(bearer || cookieToken || elianaHeader)`
     - `app/api/productos-venta/route.ts:31`: `verifyAuthToken(bearerToken || cookieToken)`
     Cuando `bearer` contiene `eliana_dt_*` o un token vencido, `verifyAuthToken(bearer)` retorna `null` y **jamás evalúa `cookieToken`**, rechazando a `@admin` aunque tenga cookie `la_finca_token` activa.

3. **Inconsistencia de cabeceras y métodos entre rutas de `/admin-pos`:**
   - `app/api/admin-pos/cargos/route.ts:15-22` y `app/api/admin-pos/zonas-mesas/route.ts:14-19` solo leen `req.cookies.get(AUTH_COOKIE_NAME)` (ignoran `Authorization: Bearer`, `X-Eliana-Token` y `X-Eliana-Admin-Access`), fallando cuando se invocan desde Desktop con `Bearer`.
   - `app/api/admin-pos/zonas-mesas/route.ts:18` y `app/api/admin-pos/cajas/route.ts:57` restringen mutaciones solo a `ADMIN` excluyendo a `GESTOR` con `acceso_admin_total`, mientras `app/admin-pos/page.tsx:86` habilita la pantalla con `hasFullSuiteAccess(user)`.
   - `lib/posApiClient.ts:1095-1101` solo adjunta `X-Eliana-Admin-Access` en `/api/admin-pos/` y `/api/pos/cajas`, omitiendo `/api/operarios` y `/api/productos-venta`; `middleware.ts:243-250` solo acepta `X-Eliana-Admin-Access` en `cajas` y `dispositivos`.
   - `app/admin-pos/page.tsx:114-120, 326, 350, 430, 492, 532, 614, 643` y `components/admin-pos/AdminCargosAccesosTab.tsx:56, 78, 101, 117, 144` mezclan `fetch()` crudo (y `window.confirm` en `AdminCargosAccesosTab.tsx:98`) con `posFetch()` en los demás paneles.

---

### 1.2 Causa raíz exacta del estado congelado `"Cargando directorio de usuarios..."` en `AdminUsuariosPersonalPanel`

1. **Bucle infinito de re-render y re-fetch ante error HTTP (`app/admin-pos/page.tsx:106-109` ↔ `components/admin-pos/AdminUsuariosPersonalPanel.tsx:107-139`):**
   - En `app/admin-pos/page.tsx:106-109`, `const notify = (type, text) => { setMsg({ type, text }); ... }` **no está memorizada con `useCallback`**.
   - En `components/admin-pos/AdminUsuariosPersonalPanel.tsx`:
     - `emitNotify` (`líneas 107-117`) depende de `[notify]`.
     - `loadData` (`líneas 119-135`) depende de `[emitNotify]`.
     - `useEffect(() => { void loadData(); }, [loadData])` (`líneas 137-139`) se dispara cada vez que cambia `loadData`.
   - Secuencia exacta del congelamiento:
     1. `loadData()` pone `setLoading(true)` (`línea 120`) → muestra `"Cargando directorio de usuarios..."` (`línea 451`) con `operarios = []` (`DIRECTORIO (0)`) y `cargos = []` (`CARGOS Y PERMISOS (0)`).
     2. `posFetch('/api/operarios...')` recibe `401 { error: "No autorizado" }`.
     3. `línea 125` llama `emitNotify('err', 'No autorizado')` → llama `notify('err', 'No autorizado')` del padre → `setMsg({ type: 'err', text: 'No autorizado' })` pinta el badge rojo `No autorizado` en el header de `/admin-pos` (`app/admin-pos/page.tsx:184-194`).
     4. Ese `setMsg` re-renderiza `AdminPosPage`, creando una **nueva referencia de `notify`** → recrea `emitNotify` → recrea `loadData` → dispara `useEffect` de nuevo → ejecuta `setLoading(true)` inmediatamente en bucle infinito (`401` → `setMsg` → nueva `notify` → `setLoading(true)` perpetuo).
2. **Mismo ciclo latente en `AdminClientesPanel` y ausencia de estado `loadError` local:**
   - `components/admin-pos/AdminClientesPanel.tsx:70-101` tiene exactamente la misma cadena `notify` → `emitNotify` → `loadClientes` → `useEffect([loadClientes])` (es quien dispara el badge rojo `No autorizado` al abrir `CLIENTES`).
   - Además, cuando se pasa la prop `notify`, ni `AdminUsuariosPersonalPanel.tsx:108-115` ni `AdminClientesPanel.tsx:71-79` guardan un estado `loadError`, por lo que ante cualquier fallo de API (una vez roto el loop) mostrarían falsamente *"No hay usuarios que coincidan con el filtro actual"* en vez de una alerta explícita con botón **"Reintentar"**.

---

### 1.3 Causa raíz exacta del Deadlock en `PosShiftGateModal` por turno abierto de fecha anterior (`forzar_cierre_previo`)

1. **Invisibilidad de la sesión abierta previa durante la hidratación (`app/api/pos/route.ts:312-350, 614-618` + `components/pos/PosAppShell.tsx:983-991, 4187`):**
   - `PosAppShell.tsx:983-991` consulta `GET /api/pos?fecha=${fechaHoy}` (`2026-12-21`).
   - `app/api/pos/route.ts:312-315` (`rpc_pos_snapshot_delta(p_fecha: fecha)`) y su fallback (`líneas 346-349`, `.eq('fecha', fecha)`) solo traen filas de `libro_caja_sesiones` con `fecha = '2026-12-21'`.
   - Como el turno sin cerrar es del `2026-12-20` (`Turno #1`), `sesionActiva` (`app/api/pos/route.ts:614-617`) resulta `null`, y el backend tampoco expone `orphanSesionActiva` en el `GET`.
   - `PosAppShell.tsx:4187` (`if (!isComanderoMode && !sesionActiva)`) bloquea la entrada al POS renderizando `<PosOpenShiftGate />` (`components/pos/PosShiftGateModal.tsx:40-352`).
2. **Callejón sin salida y fuga de jerga técnica en `ABRIR_TURNO_CAJA` (`app/api/pos/route.ts:1789-1836` + `PosAppShell.tsx:4249-4290, 4328-4331`):**
   - Al pulsar **"Abrir Turno en Caja"**, `PosAppShell.tsx:4252` envía `ABRIR_TURNO_CAJA` sin `forzar_cierre_previo`.
   - `app/api/pos/route.ts:1789-1835` detecta `huerfanasOtraFecha` (protegida en BD por el índice único parcial `idx_libro_caja_sesiones_unica_abierta` de `supabase/migrations/20261221010000_f4_unique_open_shift_and_caja_id.sql:71-73`) y responde HTTP `409`:
     - `code: 'ORPHAN_OPEN_SHIFT_PREVIOUS_DATE'`
     - `orphan_sesion: newestOpen`
     - `error: "La caja \"CAJA PRINCIPAL\" tiene un turno abierto sin cerrar de la fecha 2026-12-20 (Turno #1). Ciérralo primero o autoriza forzar_cierre_previo."`
   - `PosAppShell.tsx:4290` hace `throw new Error(data?.error)`, descartando `data.code` y `data.orphan_sesion`, y `PosOpenShiftGate` (`PosShiftGateModal.tsx:189-193`) solo imprime el texto rojo con el identificador interno `forzar_cierre_previo`, sin botón para retomar y hacer Corte Z ni botón para forzar cierre administrativo.
3. **Brechas adicionales detectadas en el flujo Online + `LanStore :4545` que deben cerrarse en el mismo fix:**
   - **Autorización y bitácora en `forzar_cierre_previo` (`app/api/pos/route.ts:1796-1815`):** Actualmente, si alguien envía `forzar_cierre_previo: true` por HTTP directo, el endpoint cierra la sesión huérfana sin validar rol `ADMIN`/`GESTOR` ni `supervisor_pin`, y sin insertar evento en `pos_auditoria_eventos`.
   - **Bloqueo de titularidad al retomar turno ajeno (`PosAppShell.tsx:4132-4185`):** Si el turno del `2026-12-20` fue abierto por otro cajero y hoy entra `@admin` a retomarlo para hacer Corte Z, la guarda `!isShiftOwner` bloquearía a `@admin` con *"TURNO ACTIVO DE OTRO USUARIO"* si no permite paso a `ADMIN`/`GESTOR` (o sesión en modo cierre de turno previo).
   - **Fecha de hoja diaria al cerrar turno de ayer (`app/api/pos/route.ts:3181`):** `CIERRE_TOTAL_CAJA` llama `recalcularHojaDiaria(todayStr, 'CAJA_MENOR')` en lugar de usar la `fecha` real de la sesión cerrada (`2026-12-20`).
   - **Desalineación en `LanStore :4545` (`src-tauri/src/main.rs:3101-3118, 3631-3648, 4688-4693, 6890`):**
     - `apply_abrir_turno_on_root` (`main.rs:3631-3648`) hoy cierra silenciosamente sesiones `ABIERTA` de fechas anteriores en cualquier `POST /lan/action` sin exigir `forzar_cierre_previo`, sin registrar evento en `eventosTurno` y sin revisar `root["sesionActiva"]` / `root["sesionesPorCaja"]`.
     - `apply_cierre_turno_on_root` (`main.rs:4688-4693`) marca `jornadaCerradaPorCaja[caja] = true` sin asociar la fecha cerrada, y `is_jornada_cerrada_for_caja` (`main.rs:3101-3118`) no compara fechas: si se hace Corte Z del turno `2026-12-20` en Modo Local, `LanStore` bloquearía erróneamente la apertura del turno de hoy (`2026-12-21`) creyendo que la jornada de hoy ya cerró.
   - **Montaje de `<PosSupervisorPinModal>` (`PosAppShell.tsx:4187, 8395`):** Como `PosAppShell` retorna temprano en `línea 4188` cuando `!sesionActiva`, `<PosSupervisorPinModal>` (`línea 8396`) no está montado mientras se muestra `PosOpenShiftGate`.

---

## 2. Plan Atómico en 2 Paquetes de Trabajo (Helium Medium)

### `WP-BUG-01` — Unificación de Autenticación Web/Desktop en `/admin-pos` y `/productos-venta` + Fin de Carga Infinita en `AdminUsuariosPersonalPanel`

#### Objetivo
Garantizar que cualquier usuario autenticado con permisos administrativos (`ADMIN`, `GESTOR`, `SUPER_ADMIN_USERNAMES` o token efímero `X-Eliana-Admin-Access`) opere sin errores `401`/`403` en `/admin-pos`, `/operarios` y `/productos-venta` tanto en navegador Web como en ventanas `suite_*` y shell de Tauri Desktop, eliminando por completo el bucle infinito `"Cargando directorio de usuarios..."`.

#### Archivos exactos a modificar / crear
1. **`lib/authServer.ts`** *(cero imports `next/*` — usar tipos estándar Web `Request`/`Headers` e interfaz estructural para `cookies`)*:
   - Crear helper canónico `resolveVerifiedRequestSession(req)` y `authorizeAdminOrGestorRequest(req, options?)`:
     - Evalúa secuencialmente **sin cortocircuitar ante un token inválido/de dispositivo**:
       1. Header `x-eliana-admin-access` → `verifyAdminAccessToken(adminAccessTok)` (retorna sesión con `role: 'ADMIN'`, `scope: 'POS_TERMINAL_ADMIN'`).
       2. Cookie `la_finca_token` (vía `req.cookies?.get(AUTH_COOKIE_NAME)?.value` o parseo seguro de `req.headers.get('cookie')`) → si existe y **no** empieza por `eliana_dt_`, `await verifyAuthToken(cookieTok)`.
       3. Header `Authorization: Bearer <tok>` → si existe y **no** empieza por `eliana_dt_`, `await verifyAuthToken(bearerTok)`.
       4. Header `x-eliana-token` → si existe y **no** empieza por `eliana_dt_`, `await verifyAuthToken(xTok)`.
     - Devuelve `{ authenticated: false, status: 401 }` solo si **ninguna** fuente contiene una sesión válida, o `{ authenticated: true, authorized: false, status: 403 }` si el usuario autenticado no es `ADMIN`/`GESTOR` ni posee `acceso_admin_total === true`.
2. **`middleware.ts`**:
   - Actualizar la extracción/verificación de sesión (`líneas 114-144`) para usar evaluación secuencial multi-fuente (`cookie` → `Bearer` no-`eliana_dt_*` → `x-eliana-token`) de modo que un `Bearer` viejo o `eliana_dt_*` jamás invalide una cookie `la_finca_token` válida ni viceversa.
   - Ampliar la aceptación de `X-Eliana-Admin-Access` (`verifyAdminAccessToken` en `líneas 241-250`) a todos los prefijos `/api/admin-pos/`, `/api/operarios` y `/api/productos-venta`.
3. **`lib/posApiClient.ts`**:
   - Crear helper puro `isStandaloneTauriPosShell()` que distinga el bundle local Tauri (`tauri.localhost`, esquema `tauri:` o puerto dev Vite `:1420`) de una ventana WebView2 Suite (`suite_*`) que ya navega sobre un origen HTTP(S) real de Next.js (`localhost:3000`, IP LAN `:3000`, `lafincaweb.vercel.app`).
   - En `getApiBaseUrl()` (`líneas 112-121`): si la página ya corre sobre un origen HTTP(S) Next.js real (ventana Web o ventana `suite_*` de Tauri), retornar **`''` (mismo origen relativo)** para que jamás desvíe llamadas de `localhost:3000` hacia `https://lafincaweb.vercel.app`. Solo resolver `DESKTOP_SERVER_URL_KEY` / `DEFAULT_CLOUD_ORIGIN` cuando se ejecuta desde el shell standalone (`tauri.localhost` / `:1420`).
   - En `posFetch()` (`líneas 1058-1138`):
     - Incluir `credentials: rest.credentials ?? (isSameOrigin ? 'same-origin' : 'include')` por defecto para garantizar envío de la cookie `HttpOnly` `la_finca_token`.
     - Separar `desktopUserJwt` (`getStoredDesktopToken()`, ignorando valores que inicien con `eliana_dt_`) de `deviceToken` (`getDeviceTokenFromBinding()`): enviar `eliana_dt_*` en `Authorization` **únicamente** hacia endpoints operativos de terminal (`/api/pos`, `/api/pos/kds`, `/api/pos/cajas`, `/api/admin-pos/dispositivos`, `PUT /api/admin-pos/cajas`), nunca hacia `/api/operarios`, `/api/admin-pos/{categorias,clientes,cargos,zonas-mesas}` ni `/api/productos-venta`.
     - Si la ventana corre sobre origen HTTP(S) Next.js con sesión por cookie y sin `desktopUserJwt`, **no** caer al proxy Rust sin cookies (`invokeDesktopHttpProxy` en `líneas 1119-1135`) salvo en el shell standalone `tauri.localhost` / `:1420`.
     - Adjuntar `inMemoryAdminAccessToken` (`X-Eliana-Admin-Access`) también para `/api/operarios` y `/api/productos-venta`.
4. **`context/AuthContext.tsx`**:
   - En `login()` (`líneas 123-139`): sincronizar `saveDesktopAuthSession(data.user, data.token, data.offlineUsers)` al iniciar sesión en Web para evitar tokens viejos desfasados en `localStorage`.
   - En `checkSession()` (`líneas 81-85`): cuando `/api/auth/me` responde `authenticated: false`, limpiar también `DESKTOP_TOKEN_KEY` si no es `eliana_dt_*`.
5. **Unificación de endpoints API (cero exports no-HTTP en `route.ts`):**
   - `app/api/operarios/route.ts` (`authorizeManager`), `app/api/admin-pos/categorias/route.ts` (`isAdminOrGestorReq`), `app/api/admin-pos/cargos/route.ts` (`GET`/`POST`/`PUT`/`DELETE`), `app/api/admin-pos/clientes/route.ts` (`authorizeManager`), `app/api/admin-pos/cajas/route.ts` (`isAdminReq`, conservando `canAssignPeripheralsReq` en `PUT` y lectura `GET`), `app/api/admin-pos/zonas-mesas/route.ts` (`isAdminReq`) y `app/api/productos-venta/route.ts` (`requireAdminOrGestor` en `POST`/`PUT`/`DELETE`, manteniendo `GET` abierto a terminales POS): delegar autorización en `authorizeAdminOrGestorRequest(req)` de `lib/authServer.ts`, retornando `401` si no hay sesión válida y `403` si el rol no tiene permisos.
6. **Unificación de paneles frontend y erradicación de carga infinita:**
   - `app/admin-pos/page.tsx`:
     - Envolver `notify` (`línea 106`) en `useCallback` con `useRef` para el `setTimeout` (identidad `[]` estable).
     - Reemplazar todos los `fetch(...)` planos (`líneas 115-119, 326, 350, 430, 492, 532, 614, 643`) por `posFetch(..., { cache: 'no-store' })` con manejo seguro de `!res.ok`.
   - `components/admin-pos/AdminUsuariosPersonalPanel.tsx`:
     - Estabilizar `notify` mediante `notifyRef = useRef(notify)` para que `emitNotify` y `loadData` tengan dependencias `[]` estables y **jamás** re-disparen `useEffect` cuando el padre muestra un mensaje.
     - Añadir estado `loadError: string | null`; limpiarlo al iniciar un intento manual, poblarlo ante `!res.ok || !data?.success` o excepción de red, garantizar `setLoading(false)` en `finally`, y renderizar bloque visual de error con botón **"Reintentar"** (en lugar de quedar en `"Cargando directorio de usuarios..."` o mostrar lista vacía engañosa).
   - `components/admin-pos/AdminClientesPanel.tsx`:
     - Aplicar la misma estabilización `notifyRef` + estado `loadError` con botón **"Reintentar"**.
   - `components/admin-pos/AdminCargosAccesosTab.tsx`:
     - Migrar los 5 `fetch(...)` (`líneas 56, 78, 101, 117, 144`) a `posFetch(...)` y reemplazar `window.confirm` (`línea 98`) por confirmación inline de 2 pasos (`confirmDeleteCargoId`).
7. **`tests/adminPosAuthAndUsersPanel.test.ts`** *(nuevo en `tests/`)*:
   - Pruebas unitarias de `authorizeAdminOrGestorRequest` / `resolveVerifiedRequestSession`:
     - Cookie `la_finca_token` válida de `@admin` + `Authorization: Bearer eliana_dt_xxx` (o JWT expirado) → **autoriza `200` por cookie** (sin cortocircuito `401`/`403`).
     - Sin cookie + `Authorization: Bearer <jwt_admin>` válido (Desktop) → **autoriza `200` por Bearer**.
     - Header `X-Eliana-Admin-Access` válido → **autoriza `200`**.
     - Rol `OPERATIVO_POS` → rechaza con `403`; sin credenciales válidas → rechaza con `401`.
   - Pruebas unitarias de `getApiBaseUrl()` / `isStandaloneTauriPosShell()` en `lib/posApiClient.ts`:
     - Ventana `suite_admin_pos` con `__TAURI_INTERNALS__` sobre `http://localhost:3000/admin-pos` o `https://lafincaweb.vercel.app/admin-pos` → `getApiBaseUrl() === ''` (mismo origen).
     - Shell standalone `http://tauri.localhost` o `http://localhost:1420` → usa `DESKTOP_SERVER_URL_KEY` / `DEFAULT_CLOUD_ORIGIN`.
   - Prueba de regresión anti-loop para el modelo de carga de `AdminUsuariosPersonalPanel` (ante error `401`/`500`, `loading` pasa a `false` en 1 solo intento, registra `loadError` y no re-ejecuta `loadData` aunque cambie la referencia de `notify`).

---

### `WP-BUG-02` — Flujo Completo de Resolución de Turno Abierto de Fecha Anterior (`Retomar y hacer Corte Z` vs `Forzar cierre previo solo Admin`) Online + LAN `:4545`

#### Objetivo
Eliminar el deadlock y la jerga técnica `forzar_cierre_previo` en `PosShiftGateModal` cuando una caja tiene una sesión `ABIERTA` de una fecha anterior, ofreciendo una UX guiada de 2 caminos claros (**Retomar para Corte Z** vs **Forzar cierre administrativo con auditoría y abrir hoy**) con paridad exacta entre Nube y `LanStore :4545`, preservando `idx_libro_caja_sesiones_unica_abierta`.

#### Diseño UX y Funcional Exacto
Cuando `GET /api/pos` (o `GET /lan/state`, o la respuesta `409 ORPHAN_OPEN_SHIFT_PREVIOUS_DATE` de `ABRIR_TURNO_CAJA`) detecta que la caja seleccionada/vinculada tiene una sesión `ABIERTA` cuya `fecha` es anterior a hoy (`orphanSesion`, ej. `2026-12-20`, `Turno #1`, cajero titular):

- **Banner claro en español operativo (cero `forzar_cierre_previo`):**
  > **Turno pendiente de cierre del [2026-12-20]**  
  > La caja **CAJA PRINCIPAL** conserva abierto el **Turno #1** del **2026-12-20** (abierto por **[Cajero]**). Elige cómo resolverlo antes de operar el día de hoy:
- **Botón 1 (Recomendado contablemente) — `"Retomar turno del [fecha] para cerrarlo (Corte Z)"`:**
  1. Entra directamente al POS fijando `resumedShiftDate = orphanSesion.fecha` (ej. `'2026-12-20'`) y cambiando automáticamente `activeTab = 'CORTE'` (la misma vista de **Corte de Caja `Shift+F4`**).
  2. Hidrata `GET /api/pos?fecha=2026-12-20&caja=...&scope=full` (o estado local equivalente en `LanStore`) para que `PosCashCutView` cargue los movimientos, ventas, abonos y efectivo esperado **reales del `2026-12-20`**, permitiendo acceso al titular del turno o a cualquier `ADMIN`/`GESTOR`.
  3. Muestra una cinta informativa superior en `PosCashCutView` indicando que se está cerrando el turno pendiente del `2026-12-20`.
  4. Al ejecutar **Corte Z (`CIERRE_TOTAL_CAJA`)**, se cierra la sesión del `2026-12-20` (`recalcularHojaDiaria` sobre `orphanSesion.fecha`, sin marcar cerrada la jornada de hoy `2026-12-21`), `PosAppShell` limpia `resumedShiftDate = null`, refresca `GET /api/pos` para la fecha de hoy y regresa limpio a `PosOpenShiftGate` listo para abrir el turno de hoy.
- **Botón 2 (Contingencia administrativa) — `"Forzar cierre del turno anterior y abrir hoy"`:**
  1. **Paso 1 → Paso 2 inline (cero `window.confirm`):** Al hacer clic, despliega tarjeta de confirmación inline dentro de `PosOpenShiftGate` explicando:
     *"Se cerrará administrativamente el Turno #[N] del [fecha] dejando constancia en la bitácora de auditoría para revisión, y se abrirá inmediatamente el turno de hoy con el monto inicial indicado."*  
     Botones: **`"Confirmar cierre administrativo y abrir hoy"`** y **`"Cancelar"`**.
  2. **Control estricto de permisos (`ADMIN`/`GESTOR` o `PosSupervisorPinModal`):**
     - Si el usuario autenticado actual ya es `ADMIN` o `GESTOR` (`hasFullSuiteAccess`), ejecuta directamente al confirmar el Paso 2.
     - Si el usuario es `OPERATIVO_POS` (o ingresa credenciales de cajero operativo), al confirmar el Paso 2 abre `<PosSupervisorPinModal>` (`z-[10120]`) solicitando PIN de Supervisor/Administrador y valida dicho PIN antes de proceder.
  3. **Ejecución Online y Modo Local (`LanStore :4545`):**
     - Envía `ABRIR_TURNO_CAJA` con `forzar_cierre_previo: true` (y `supervisor_pin` / `autorizado_por` cuando aplique).
     - Cierra la sesión previa (`estado = 'CERRADA'`, `hora_cierre = nowIso`, etiqueta `[CIERRE FORZADO ADMIN: TURNO PREVIO YYYY-MM-DD AUTORIZADO POR <Nombre>]` en `observaciones` y `observaciones_cierre`), registra evento antifraude `CIERRE_FORZADO_TURNO_PREVIO` (`nivel_riesgo: 'ALTO'`, `estado_revision: 'PENDIENTE_REVISION_ADMIN'`) en `pos_auditoria_eventos` (y en `eventosTurno` local), e inserta de inmediato la nueva sesión `ABIERTA` de hoy respetando `idx_libro_caja_sesiones_unica_abierta`.

#### Archivos exactos a modificar / crear
1. **`lib/posShiftResolutionModel.ts`** *(nuevo helper puro, cero React/Next)*:
   - Tipos y funciones puras para detectar `OrphanOpenShiftInfo`, formatear mensajes humanos sin jerga técnica, decidir si el usuario actual puede autorizar cierre forzado directo (`canDirectForceCloseOrphanShift`) o requiere PIN de supervisor (`requiresPinForForceClose`), y construir el payload de `ABRIR_TURNO_CAJA` / estado de retoma.
2. **`app/api/pos/route.ts`**:
   - En `GET /api/pos` (`líneas 312-380, 614-620, 930-945`):
     - Consultar también cualquier sesión `ABIERTA` de `libro_caja_sesiones` para la caja solicitada con `fecha < fecha` (cuando `sesionActiva` del `fecha` consultado sea `null`) y exponer `orphanSesionActiva` en el JSON de respuesta para detección proactiva inmediata al abrir `/pos`.
   - En `POST /api/pos` → `ABRIR_TURNO_CAJA` (`líneas 1788-1836`):
     - Reemplazar el mensaje del `409 ORPHAN_OPEN_SHIFT_PREVIOUS_DATE` eliminando `"forzar_cierre_previo"` por texto claro en español, manteniendo `code: 'ORPHAN_OPEN_SHIFT_PREVIOUS_DATE'` y `orphan_sesion: newestOpen`.
     - Cuando `forzarCierrePrevio && !isOutboxReplay`: exigir que `reqSession` sea `ADMIN`/`GESTOR`, o que las credenciales del cajero correspondan a `ADMIN`/`GESTOR`, o que `body.supervisor_pin` sea válido vía `verifySupervisorPin(body.supervisor_pin)` (`lib/supervisorAuth.ts`); de lo contrario responder `403` `{ code: 'FORBIDDEN_FORCE_CLOSE_PREVIOUS_SHIFT', error: 'Solo un Administrador o Supervisor con PIN válido puede forzar el cierre de un turno anterior.' }`.
     - Al cerrar cada `h` de `huerfanasOtraFecha`, sellar `[CIERRE FORZADO ADMIN: TURNO PREVIO ${h.fecha} AUTORIZADO POR ${authorizerName}]` e insertar registro en `pos_auditoria_eventos` (`tipo_alerta: 'CIERRE_FORZADO_TURNO_PREVIO'`, `nivel_riesgo: 'ALTO'`, `estado_revision: 'PENDIENTE_REVISION_ADMIN'`, `sesion_caja_id: h.id`, `caja_id`, `caja_nombre`, `usuario_cajero: authorizerName`, `metadata`).
   - En `POST /api/pos` → `CIERRE_PARCIAL_TURNO` / `CIERRE_TOTAL_CAJA` (`líneas 3129-3188`):
     - Resolver la fila de `libro_caja_sesiones` por `sesion_id` (sin filtrar por `todayStr` cuando `sesion_id` viene explícito) y pasar `targetSesionFecha` (`existingSes?.fecha || todayStr`) a `recalcularHojaDiaria(targetSesionFecha, 'CAJA_MENOR')` para no marcar cerrada la hoja diaria de hoy al cerrar un turno atrasado de ayer.
3. **`src-tauri/src/main.rs` (`LanStore :4545`)**:
   - En `apply_abrir_turno_on_root` (`líneas 3502-3649`) y su invocador `POST /lan/action` (`líneas 6890-6925`):
     - Añadir parámetro `is_outbox_replay: bool` (`true` en `línea 2909`, `false` en `línea 6890`).
     - Buscar sesiones `ABIERTA` de la misma caja con `s_fecha != fecha` en `sesiones`, `sesionesHoy`, `sesionActiva` y `sesionesPorCaja`.
     - Si existe sesión `ABIERTA` de fecha anterior y `!forzar_cierre_previo && !is_outbox_replay`: retornar error estructurado `ORPHAN_OPEN_SHIFT_PREVIOUS_DATE` incluyendo `orphan_sesion` y mensaje limpio (sin cerrar silenciosamente el turno).
     - Si `forzar_cierre_previo || is_outbox_replay`: cerrar la sesión previa (`estado = "CERRADA"`, `hora_cierre = iso_now`, observación de auditoría), anexar evento `CIERRE_FORZADO_TURNO_PREVIO` en `root["eventosTurno"]`, conservar `"forzar_cierre_previo": true` en `op_json` (para que `SYNC_OUTBOX_BATCH` lo replique sin `409` al reconectar), actualizar `root["fecha"] = fecha` y limpiar `jornadaCerradaPorCaja[req_caja_nombre] = false` para la nueva fecha.
   - En `is_jornada_cerrada_for_caja` (`líneas 3101-3118`) y `apply_cierre_turno_on_root` (`líneas 4688-4694`):
     - Validar fecha (`jornadaCerradaFechaPorCaja` o coincidencia `s.fecha == target_fecha` en sesiones `CERRADA_TOTAL`) para que ejecutar el Corte Z de un turno del `2026-12-20` jamás bloquee la apertura del turno del `2026-12-21`.
   - En la lectura de estado local (`GET /lan/state`): exponer `orphanSesionActiva` cuando la sesión `ABIERTA` local pertenezca a una fecha `< today_colombia` y no se haya pedido explícitamente `?fecha=<orphan_fecha>`.
4. **`components/pos/PosShiftGateModal.tsx`** *(cero imports `next/*`, cero `window.confirm`)*:
   - Recibir props `orphanSesion?: SesionCaja | null`, `canDirectForceClose?: boolean`, `onResumeOrphanShiftForCut?: (sesion: SesionCaja) => Promise<void> | void` y extender `onOpenShift` con `forzar_cierre_previo?: boolean` / `supervisor_pin?: string`.
   - Renderizar la tarjeta de resolución con **Botón 1** (*"Retomar turno del [fecha] para cerrarlo (Corte Z)"*) y **Botón 2** (*"Forzar cierre del turno anterior y abrir hoy"*) + confirmación inline de 2 pasos.
5. **`components/pos/PosAppShell.tsx`**:
   - Guardar `orphanSesionActiva` desde `GET /api/pos` / `GET /lan/state` y también capturarla si `ABRIR_TURNO_CAJA` devuelve `code === 'ORPHAN_OPEN_SHIFT_PREVIOUS_DATE'` + `orphan_sesion`.
   - Soportar `resumedOrphanDate: string | null` (`resumedOrphanDateRef`):
     - Al pulsar **Botón 1**, fijar `resumedOrphanDate = orphan.fecha`, `setSesionActiva(orphan)`, `setActiveTab('CORTE')` y ejecutar `fetchPosState('full', { force: true, fechaOverride: orphan.fecha })`.
     - En la guarda de titularidad (`líneas 4132-4141`), permitir acceso cuando `Boolean(resumedOrphanDate)` y el usuario sea `isShiftOwner || user.role === 'ADMIN' || user.role === 'GESTOR'`.
     - Al completar `onExecuteCierre` (`líneas 6651-6689`), si `resumedOrphanDate` estaba activo, restablecer `setResumedOrphanDate(null)`, `setOrphanSesionActiva(null)`, `setSesionActiva(null)` y refrescar `fetchPosState('full', { force: true })` sobre la fecha actual.
   - Al pulsar **Botón 2**, si el usuario no es `ADMIN`/`GESTOR`, solicitar PIN con `<PosSupervisorPinModal>` (montando `<PosSupervisorPinModal>` también en la rama de retorno temprano `!sesionActiva` en `z-[10120]` y validando offline con `verifySupervisorPinOffline` cuando esté en Modo Local) y enviar `forzar_cierre_previo: true` + `supervisor_pin`.
6. **Pruebas automatizadas en `tests/` y `src-tauri`:**
   - **`tests/posOrphanShiftResolution.test.ts`** *(nuevo en `tests/`)*:
     - Verifica detección de turno abierto de fecha anterior, ausencia total del literal `forzar_cierre_previo` en mensajes al usuario, permisos `ADMIN`/`GESTOR` vs exigencia de PIN para `OPERATIVO_POS`, construcción de payload `forzar_cierre_previo: true`, y flujo de retoma (`resumedOrphanDate` → `CORTE` → reset a fecha actual tras Corte Z).
   - **Tests Rust en `src-tauri/src/main.rs` (`#[cfg(test)]`)**:
     - `lan_abrir_turno_rejects_previous_date_orphan_without_force_flag`: verifica que `POST /lan/action` (`is_outbox_replay = false`) devuelve `ORPHAN_OPEN_SHIFT_PREVIOUS_DATE` + `orphan_sesion` sin cerrar silenciosamente el turno previo.
     - `lan_abrir_turno_force_closes_previous_date_orphan_and_records_audit`: verifica que con `forzar_cierre_previo: true` cierra la sesión `2026-12-20`, registra `CIERRE_FORZADO_TURNO_PREVIO` en `eventosTurno` y abre el turno `2026-12-21`.
     - `lan_cierre_total_previous_date_does_not_block_opening_today`: verifica que hacer Corte Z sobre la sesión `2026-12-20` no marca cerrada la jornada del `2026-12-21`.

#### Las 6 Compuertas Obligatorias de Verificación Final (al cerrar `WP-BUG-02`)
1. **Compuerta 1 — Aislamiento Vite/Tauri (`0` imports `next/*`):** Verificar `0` ocurrencias de `from 'next/` o `import("next/` en `lib/*`, `hooks/pos/*`, `components/pos/*`, `components/comandero/*` y `components/admin-pos/*`, y `0` exports no-HTTP en `app/api/**/route.ts`.
2. **Compuerta 2 — TypeScript Estricto:** `npx tsc --noEmit` con `0` errores.
3. **Compuerta 3 — Suite Unitaria Vitest en `tests/`:** `npm run test:unit` al 100% en verde (incluyendo `tests/adminPosAuthAndUsersPanel.test.ts` y `tests/posOrphanShiftResolution.test.ts`; `0` archivos en `__tests__/`).
4. **Compuerta 4 — Pruebas Rust (`LanStore :4545` / SQLite):** `cargo test --manifest-path src-tauri/Cargo.toml` al 100% en verde.
5. **Compuerta 5 — Build Producción Web Next.js:** `npm run build` exitoso sin errores de rutas ni SSR/Edge.
6. **Compuerta 6 — Builds UI Desktop + Comandero + Cargo Check:** `npm run pos:build:ui`, `npm run comandero:build:ui` y `cargo check --manifest-path src-tauri/Cargo.toml` exitosos, actualizando `docs/PROJECT_CONTEXT.md` (`< 350` líneas).

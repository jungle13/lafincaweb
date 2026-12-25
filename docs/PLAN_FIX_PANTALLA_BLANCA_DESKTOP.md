# PLAN MAESTRO — Auditoría Forense y Corrección Definitiva de Pantalla Blanca en ELIANA POS Desktop (`WP-BOOT-FIX-02`)

> **Fecha de auditoría:** 2026-12-25  
> **Binario auditado:** `la-finca-pos.exe` `v2.4.0` (`src-tauri/target/release/la-finca-pos.exe` e instalado en `%LOCALAPPDATA%\ELIANA POS\la-finca-pos.exe`, ambos empaquetando `index-CqfrMpEb.js` + `index-BdWKJ2Wt.css`)  
> **Estado del repositorio:** Árbol `git` intacto (solo creación de este documento de planificación).  
> **Modelo objetivo de ejecución:** **Gemini Helium Medium** (sub-tareas atómicas secuenciales con diffs quirúrgicos).

---

## 1. Resumen Ejecutivo — Causa Raíz Demostrada (No Hipótesis)

La pantalla blanca total tras mostrar el logo inicial durante ~3.5 segundos —sin activar `DesktopRootErrorBoundary`— es producida por el **acoplamiento exacto de 3 defectos reales** verificados en disco, en WebView2 (`EBWebView` LevelDB), en Chromium headless (`http://tauri.localhost/`) y en un binario Rust aislado con el mismo `Cargo.lock`:

1. **Pánico fatal en hilo Tokio de Rust dentro de `desktop_http_proxy` (`src-tauri/Cargo.toml:14` + `src-tauri/src/main.rs:11214-11225`):**
   - `src-tauri/Cargo.toml:14` compila `reqwest` con `default-features = false, features = ["rustls-no-provider"]`, pero `fn main()` (`src-tauri/src/main.rs:11952`) **nunca instala un `rustls::crypto::CryptoProvider`**.
   - Antes de `WP-UPD-01` (`commit b22995e`), un segundo `useEffect` en `pos-desktop/main.tsx` disparaba `void checkUpdates()` en `T = 0 ms` en paralelo con `bootstrap()`, invocando `tauri-plugin-updater` (`updater.check()`), el cual instalaba accidentalmente `rustls::crypto::ring::default_provider().install_default()` (`tauri-plugin-updater-2.14.1/src/updater.rs:578-582`) **antes** de que se usara `desktop_http_proxy`.
   - `WP-UPD-01` (`commit b22995e`) eliminó ese `void checkUpdates()` inicial y movió `await checkUpdates(...)` a `pos-desktop/main.tsx:277`, **después** de `await posFetch('/api/pos/cajas?...', { timeoutMs: 3500 })` (`pos-desktop/main.tsx:180`).
   - Al arrancar hoy, `https://lafincaweb.vercel.app` responde `HTTP 402` (`x-vercel-error: DEPLOYMENT_DISABLED`, texto plano `"Payment Required"` sin cabeceras CORS para `http://tauri.localhost`). El `fetch()` del WebView2 falla por CORS en `< 250 ms` (`elapsedMs < 1500`) y `posFetch` entra al fallback nativo `invokeDesktopHttpProxy` (`lib/posApiClient.ts:1384-1397`) → `invoke('desktop_http_proxy')` (`src-tauri/src/main.rs:11214`).
   - `reqwest::Client::builder().build()` **entra en pánico (`panic!`, no `Err`)** en `reqwest-0.13.5/src/async_impl/client.rs:2501:5`:
     ```text
     thread 'tokio-runtime-worker' panicked at reqwest-0.13.5\src\async_impl\client.rs:2501:5:
     No rustls crypto provider is configured. When using the `rustls-no-provider` feature you must install a crypto provider before building a Client.
     ```
2. **Promesa IPC de Tauri colgada indefinidamente sin timeout JS (`lib/posApiClient.ts:919-939` + `pos-desktop/main.tsx:180`):**
   - Al morir por `panic!` la tarea asíncrona de Tokio en `desktop_http_proxy`, la promesa JS de `window.__TAURI_INTERNALS__.invoke('desktop_http_proxy', ...)` (`lib/posApiClient.ts:931`) **no se resuelve ni se rechaza jamás** (no tiene `Promise.race` de timeout en JS).
   - Como consecuencia, `await posFetch('/api/pos/cajas?...')` en `pos-desktop/main.tsx:180` queda suspendido para siempre: nunca ejecuta la línea `253` (`syncLanNodeConfigToRust` → `configure_lan_node`) ni el `finally { setChecking(false); }` de la línea `301`. `checking` permanece en `true` indefinidamente.
   - **Prueba forense en disco de la máquina afectada (`%APPDATA%\com.eliana.pos`):** el proceso activo `la-finca-pos.exe` (`PID 17924`, iniciado `25/12/2026 16:26:50`) actualizó `eliana_pos_local.db-shm` en `setup()` a las `25/12/2026 16:26:51`, pero **`lan_node_config.json` conservó `LastWriteTime = 24/12/2026 21:13:01`**, demostrando que la ejecución se detuvo exactamente entre la línea `180` (`posFetch` → `desktop_http_proxy`) y la línea `253` (`configure_lan_node`).
3. **Desaparición programada del logo a `null` a los `3520 ms` (`components/brand/ElianaBootSplash.tsx:20,39-61` + `pos-desktop/main.tsx:660-667`):**
   - Durante `T = 0..3200 ms`, `DesktopAuthGate` evalúa `if (checking || !bootSplashDone)` (`pos-desktop/main.tsx:660`) y muestra `<ElianaBootSplash ready={!checking} minDurationMs={950} onFinished={() => setBootSplashDone(true)} />`.
   - A los `3200 ms`, el watchdog interno de `ElianaBootSplash` (`maxWaitMs = 3200`, `ElianaBootSplash.tsx:39-41`) fuerza `setForceReady(true)` e inicia el fade-out de `320 ms` (`opacity: 0`), **ignorando que `ready` (`!checking`) sigue siendo `false`**.
   - A los `3520 ms` (`ElianaBootSplash.tsx:50-56`), ejecuta `setGone(true)` y `onFinished()` (`setBootSplashDone(true)`).
   - `DesktopAuthGate` re-renderiza `if (checking || !bootSplashDone)` → como `checking === true`, la condición sigue siendo `true` y mantiene montada la misma instancia de `<ElianaBootSplash>`, la cual ejecuta `if (gone) return null;` (`ElianaBootSplash.tsx:61`).
   - Resultado reproducido de forma idéntica en Chromium sobre `http://tauri.localhost/` con el bundle real `src-tauri/dist`:
     ```json
     {"url":"http://tauri.localhost/","rootChildren":0,"htmlHead":"","firstRect":null,"text":""}
     ```
     `#root` queda con **0 nodos hijos** sobre `<body class="bg-white">`, sin lanzar ninguna excepción JS.

---

## 2. Auditoría Forense Completa en 5 Fases (`archivo:línea`)

### Fase 1 — Qué dibuja el logo inicial y qué ocurre milisegundo a milisegundo

1. **No existe splash nativo en Rust/Tauri:** `src-tauri/tauri.conf.json:13-25` define una única ventana `"main"` (`visible` por defecto `true`, `maximized: true`, `decorations: false`), y `src-tauri/src/main.rs:11967-11993` (`setup`) solo inicializa SQLite (`eliana_pos_local.db`), `LanStore` y el servidor TCP `:4545`.
2. **Capa 1 del logo (HTML estático pre-React, `T = 0..60 ms`):**
   - `pos-desktop/index.html:9-14` y el compilado `src-tauri/dist/index.html:10-16` contienen dentro de `<div id="root">` un overlay inline blanco (`#ffffff`) con `<img src="/brand/logo-eliana-color.svg" style="height:64px;width:auto;" />`.
   - Nada en `index.html` elimina ese `<img>`; la **única** instrucción capaz de vaciar `#root` es `ReactDOM.createRoot(rootElement).render(...)` en `pos-desktop/main.tsx:1096-1101` (lo cual demuestra que el bundle `/assets/index-CqfrMpEb.js` sí cargó y sí ejecutó el montaje inicial de React).
3. **Capa 2 del logo (Componente React `<ElianaBootSplash>`, `T = 60..3520 ms`):**
   - Al montar `<DesktopAppRoot />` (`pos-desktop/main.tsx:1061-1073`), `isTauriDesktop()` es `true` (`window.__TAURI_INTERNALS__` inyectado por `withGlobalTauri: true` en `src-tauri/tauri.conf.json:13`) y `window.location.pathname` es `'/'`, por lo que monta `<DesktopAuthGate />` dentro de `<DesktopRootErrorBoundary>`.
   - `DesktopAuthGate` nace con `checking = true` (`pos-desktop/main.tsx:85`) y `bootSplashDone = false` (`pos-desktop/main.tsx:110`), entrando en `pos-desktop/main.tsx:660-667` y renderizando `<ElianaBootSplash>`, que pinta `<ElianaBrandLogo theme="light" size="xl" />` (`components/brand/ElianaBootSplash.tsx:73`) sobre un contenedor `fixed inset-0 z-[26000] bg-[#FFFFFF]`.
4. **Qué dispara la desaparición del logo y qué ocurre en el milisegundo `3520`:**
   - `ElianaBootSplash.tsx:39-41` programa `setTimeout(() => setForceReady(true), maxWaitMs)` (`maxWaitMs = 3200`).
   - En `T = 3200 ms`, `ElianaBootSplash.tsx:44-47` evalúa `if ((!ready && !forceReady) || !minElapsed) return;` → pasa porque `forceReady === true` y `minElapsed === true` (`950 ms`), activando `setFadingOut(true)`.
   - En `T = 3520 ms` (`3200 + 320 ms`), `ElianaBootSplash.tsx:50-56` ejecuta `setGone(true)` y `onFinished()` → `setBootSplashDone(true)` en `DesktopAuthGate`.
   - En el re-render inmediato, `DesktopAuthGate` evalúa `if (checking || !bootSplashDone)` (`pos-desktop/main.tsx:660`). Como `bootstrap()` sigue colgado (`checking === true`), vuelve a retornar `<ElianaBootSplash />`, pero `ElianaBootSplash.tsx:61` ejecuta **`if (gone) return null;`**, dejando `<div id="root"></div>` completamente vacío.

---

### Fase 2 — Verificación del bundle compilado (`src-tauri/dist`) y empaquetado `.exe`

1. **Correspondencia exacta entre `src-tauri/dist` y `la-finca-pos.exe`:**
   - `package.json:20-23`: `"pos:build": "npm run pos:build:ui && node scripts/tauri-build.mjs"` y `src-tauri/tauri.conf.json:6-8` (`"beforeBuildCommand": "npm run pos:build:ui"`, `"frontendDist": "./dist"`).
   - Timestamps verificados en disco:
     - `src-tauri/dist/index.html` y `src-tauri/dist/assets/index-CqfrMpEb.js` (`2,083,639` bytes): `25/12/2026 16:21:02`.
     - `%LOCALAPPDATA%\ELIANA POS\la-finca-pos.exe`: `25/12/2026 16:22:52` (`v2.4.0`).
     - `src-tauri/target/release/la-finca-pos.exe`: `25/12/2026 16:23:19` (`v2.4.0`).
   - Inspección binaria directa de ambos `.exe` confirmó que los dos contienen embebidos exactamente los hashes `index-CqfrMpEb.js` e `index-BdWKJ2Wt.css`. No hay desfase de caché ni ruta equivocada.
2. **Ausencia de errores de evaluación top-level, TDZ o `process.env` en el bundle JS:**
   - Escaneo completo de `src-tauri/dist/assets/*.js`: Vite reemplazó `process.env` en `lib/empresaConfig.ts:125-131` por un objeto vacío `Au = {}`; las únicas referencias residuales a `process` en dependencias (`jspdf`) están protegidas con `typeof process < "u"`.
   - `WP-BOOT-FIX-01` (`commit 53530e5`) ya rompió el ciclo `posOptimisticEngine ↔ posSplitBillingEngine` extrayendo `lib/posSplitTagUtils.ts` y corrigió `publicDir` en `vite.desktop.config.ts:7`.
3. **Reproducción en navegador real (Playwright Chromium) sobre `http://tauri.localhost/` sirviendo `src-tauri/dist`:**
   - **Con `desktop_http_proxy` mockeado respondiendo rápido (`402`):** el bundle `src-tauri/dist` carga y renderiza sin ningún `pageerror` las 5 vistas posibles (`PosFirstTimeTerminalWizard`, `ElianaLoginSurface`, `ElianaDesktopHub`, `PosAppShell` con las **22 claves reales extraídas de `EBWebView\Default\Local Storage\leveldb\002381.ldb`** —sesión `jenifer` `OPERATIVO_POS` + snapshot de `629 KB` + `DRAWER`— y `PosWaiterPinGate` en modo Comandero).
   - **Con `desktop_http_proxy` sin resolver (simulando el pánico real de Tokio en Rust) o red tardando `> 3.52 s`:** en `T = 100..3200 ms` se ve el logo SVG de `ElianaBootSplash`, y en `T >= 3520 ms` `#root` pasa a `rootChildren: 0, htmlHead: ""` (pantalla blanca total sin `pageerror`).

---

### Fase 3 — Auditoría de ramas de render, navegación y `localStorage` (`main.tsx` y `PosAppShell.tsx`)

1. **Ramas de retorno en `DesktopAuthGate` (`pos-desktop/main.tsx:660-895`):**
   - `línea 660`: `if (checking || !bootSplashDone)` → **`<ElianaBootSplash>` retorna `null` cuando `gone === true` (`T >= 3520 ms`) mientras `checking === true`**. **(CAUSA DIRECTA DEL DOM VACÍO).**
     - Además, incluso sin pánico en Rust, desde `WP-UPD-01` `bootstrap()` encadena en serie `posFetch('/api/pos/cajas', { timeoutMs: 3500 })` (`línea 180`) + `checkUpdates()` (`posFetch('/api/pos/version', { timeoutMs: 5000 })` + `checkDesktopBinaryUpdate()` sin timeout corto en `líneas 133-139, 277`) **antes** del `finally { setChecking(false); }` (`línea 301`). Cualquier red lenta (`3.5 s + 5 s = 8.5 s > 3.52 s`) provoca entre `5 s` y `30+ s` de pantalla blanca total.
   - `línea 671`: `if (!terminalBinding)` → `<PosFirstTimeTerminalWizard />` (`min-h-screen bg-white`). Hallazgo secundario en `components/pos/PosFirstTimeTerminalWizard.tsx:101`: ejecuta `await res.json()` sin `parseJsonSafe`, mostrando error crudo `Unexpected token 'P', "Payment Required"` ante HTTP `402`.
   - `línea 689`: `if (terminalBinding.rolTerminal === 'COMANDERO')` → `<PosAppShell user={null} initialTab="MESAS" isStandaloneDesktop={true} />` (`fixed inset-0 h-dvh-safe`, nunca `null`).
   - `línea 707`: `if (session)` → `ElianaDesktopHub` (`min-h-screen flex flex-col`) o `PosAppShell` (`fixed inset-0 h-dvh-safe`).
   - `línea 794`: `if (isStandby)` → `<ElianaBrandStandbyScreen />` (`fixed inset-0 z-[25000]`).
   - `línea 807`: default → `<ElianaLoginSurface />` (`min-h-screen w-full`).
2. **Ramas de retorno tempranas en `PosAppShell.tsx` (`líneas 4870-5595`):**
   - `línea 4870`: `if (isComanderoMode && !isStandaloneDesktop && !bootSplashDone)` → usa `!bootSplashDone` (sin `loading ||`), por lo que cuando `onFinished` pone `bootSplashDone = true` sale inmediatamente a `if (loading)` (`línea 4880`).
   - `línea 4880`: `if (loading)` → spinner `"Verificando estado del turno..."` (`fixed inset-0 w-screen h-screen`).
   - `línea 4891`: `if (isComanderoMode && standbyMode && !activeWaiter)` → `<ElianaBrandStandbyScreen />`.
   - `línea 4906`: `if (isComanderoMode && !activeWaiter)` → `<PosWaiterPinGate />`.
   - `línea 5063`: `if (!isComanderoMode && sesionActiva?.estado === 'ABIERTA' && user)` con otro titular → pantalla `"TURNO ACTIVO DE OTRO USUARIO"`.
   - `línea 5131`: `if (!isComanderoMode && !sesionActiva)` → `PosCashCutView` (`readOnlyDailyClosedMode`) o `<PosOpenShiftGate />`.
   - Ninguna rama de `PosAppShell.tsx` retorna `null` ni contenedores de altura `0` (`h-dvh-safe` está definido con fallback `100vh` + `100dvh`).
3. **Auditoría de `window.location` en WebView2 (`http://tauri.localhost/`):**
   - En `PosAppShell.tsx:408-427, 4745-4753, 4831-4838`, todas las redirecciones `window.location.href = '/'` o `'/?standby=1'` están protegidas por `onDesktopLogout` o `isStandaloneDesktop || isTauriDesktop()`, que en Desktop son provistos siempre por `DesktopAuthGate` (`pos-desktop/main.tsx:699, 789`). No hay navegación fuera de `http://tauri.localhost/` durante el arranque.
4. **Explicación exacta de por qué `WP-BOOT-FIX-01` (`DesktopRootErrorBoundary`) NO atrapó ni mostró el fallo:**
   - **Límite arquitectónico de React Error Boundaries:** `getDerivedStateFromError` y `componentDidCatch` (`pos-desktop/main.tsx:969-984`) **únicamente** capturan excepciones síncronas lanzadas durante `render()`, constructores o métodos de ciclo de vida de componentes hijos.
   - En este fallo **jamás se lanza ninguna excepción en JavaScript**:
     1. El pánico ocurre en **Rust** en un worker thread de Tokio (`desktop_http_proxy`), lo que deja la `Promise` del IPC pendiente en memoria sin rechazarla (`unhandledrejection` tampoco se dispara).
     2. `ElianaBootSplash` retorna el valor válido `null` en `render()` (`if (gone) return null;`), lo cual para React es un árbol vacío completamente legal.
   - **Por qué `tests/posDesktopBootSmoke.test.tsx` pasó en verde sin detectarlo:** usó `renderToStaticMarkup(<DesktopAppRoot />)` (render SSR estático en `T = 0 ms`, donde `useEffect`, `bootstrap()`, timers `3520 ms` y el comando Rust `desktop_http_proxy` nunca se ejecutan).

---

### Fase 4 — Cruce de `git log` / `git diff` contra versiones previas

| Commit | Cambio introducido | Relación con la pantalla blanca |
| :--- | :--- | :--- |
| `1dcabff` (`WP-UX-05`) .. `1bb8db1` (`WP-PIN-02`) | Drawer de tickets, Split-Billing (`WP-SPLIT-01..03`) y Login Solo-PIN (`WP-PIN-01..02`). | Introdujo un ciclo de imports `posOptimisticEngine ↔ posSplitBillingEngine` (ya resuelto en `53530e5`), pero el arranque de `DesktopAuthGate` aún disparaba `checkUpdates()` en paralelo al montar. |
| **`b22995e` (`WP-UPD-01`)** | En `pos-desktop/main.tsx`, **eliminó** `void checkUpdates()` del segundo `useEffect` y metió `await checkUpdates(...)` dentro de `bootstrap()` **después** de `await posFetch('/api/pos/cajas')`, antes de `setChecking(false)`. | **Detonante directo:** (1) `posFetch` ahora corre e invoca `desktop_http_proxy` **antes** de que `tauri-plugin-updater` inicialice `rustls::crypto::ring::default_provider()`, provocando el `panic!` de `reqwest 0.13`; y (2) sumó `checkUpdates()` al tiempo bloqueante de `checking`, superando los `3520 ms` de `ElianaBootSplash`. |
| `53530e5` (`WP-BOOT-FIX-01`) | Creó `lib/posSplitTagUtils.ts`, fijó `publicDir` en `vite.desktop.config.ts`, envolvió `bootstrap()` en `try/catch/finally` y agregó `DesktopRootErrorBoundary`. | Resolvió el ciclo de imports y los assets `/brand/*`, pero `try/catch/finally` no puede continuar cuando `await posFetch(...)` queda en `pending` infinito, y `DesktopRootErrorBoundary` no actúa sobre retornos `null`. |

---

### Fase 5 — Auditoría del arranque nativo Tauri / WebView2 (`main.rs` y `tauri.conf.json`)

1. **`src-tauri/Cargo.toml:14` y TLS en Rust:**
   - `reqwest = { version = "0.13", default-features = false, features = ["rustls-no-provider"] }`.
   - En `src-tauri/Cargo.lock:2957-2968`, `rustls 0.23.46` y `ring 0.17.14` **ya están compilados y bloqueados** por `tauri-plugin-updater 2.14.1`.
   - Prueba empírica realizada en binario aislado con el mismo `Cargo.lock`:
     - **Sin `install_default()`:** `reqwest::Client::builder().build()` **paniquea** en `reqwest-0.13.5/src/async_impl/client.rs:2501:5`.
     - **Con `rustls::crypto::ring::default_provider().install_default()`:** el cliente construye en `< 1 ms` y completa el request TLS real hacia `https://lafincaweb.vercel.app/api/pos/version` devolviendo limpiamente `StatusCode(402)`.
2. **Servidor `LanStore :4545`, ventanas y capabilities:**
   - `PID 17924` escucha correctamente en `0.0.0.0:4545` (`LISTENING`) y abre la ventana `"main"` maximizada.
   - `src-tauri/capabilities/default.json` otorga `core:default` y `updater:default` a `["main", "suite_*"]`; `csp: null` en `src-tauri/tauri.conf.json:27` permite el script inline de guarda pre-React en `pos-desktop/index.html`.
3. **Visibilidad de errores fatales bajo `windows_subsystem = "windows"` (`src-tauri/src/main.rs:1`):**
   - En release de Windows no existe `stderr` de consola, por lo que cualquier `panic!` en un hilo de Rust/Tokio desaparece sin rastro. Es indispensable instalar un `std::panic::set_hook` que registre en `%APPDATA%\com.eliana.pos\eliana_boot_crash.log` + el guardián DOM pre-React en `pos-desktop/index.html`.

---

## 3. Plan Atómico de Corrección (`WP-BOOT-FIX-02`) — Ejecutable por Gemini Helium Medium

> **Instrucciones para el agente ejecutor:** Ejecuta las 5 sub-tareas en estricto orden secuencial (`2.1 → 2.2 → 2.3 → 2.4 → 2.5`). Aplica **únicamente diffs quirúrgicos** sobre las funciones y líneas indicadas. **No** modifiques motores tributarios, arqueos X/Z, RBAC ni esquemas SQL.

---

### Sub-tarea 2.1 — Capa Rust / Tauri: Proveedor TLS `ring` al inicio, blindaje de `desktop_http_proxy` y bitácora de pánicos

- **Objetivo:** Eliminar de raíz el `panic!` de `reqwest 0.13` (`No rustls crypto provider is configured`) en `desktop_http_proxy` desde el milisegundo `0` del proceso nativo y persistir en disco cualquier pánico futuro en `<appData>\com.eliana.pos\eliana_boot_crash.log`.
- **Archivos exactos a tocar:**
  - `[MODIFICAR]` `src-tauri/Cargo.toml`
  - `[MODIFICAR]` `src-tauri/src/main.rs`
- **Cambios precisos por archivo:**
  1. **`src-tauri/Cargo.toml` (líneas `11-18`):**
     - Agregar dependencia directa a `rustls` reutilizando exactamente la versión y features ya presentes en `Cargo.lock` (`v0.23.46` con `ring`, cero descargas nuevas):
       ```toml
       rustls = { version = "0.23", default-features = false, features = ["ring", "std", "tls12"] }
       ```
  2. **`src-tauri/src/main.rs` — Helper TLS y `desktop_http_proxy` (líneas `11211-11260`):**
     - Crear función idempotente `fn ensure_rustls_crypto_provider()`:
       ```rust
       fn ensure_rustls_crypto_provider() {
           if rustls::crypto::CryptoProvider::get_default().is_none() {
               let _ = rustls::crypto::ring::default_provider().install_default();
           }
       }
       ```
     - Invocar `ensure_rustls_crypto_provider();` en la **primera línea** de `desktop_http_proxy` (antes de `PROXY_CLIENT.get_or_init(...)`) y reemplazar `PROXY_CLIENT` por inicialización segura sin `reqwest::Client::new()` paniqueable: si `PROXY_CLIENT.get()` es `None`, construir con `reqwest::Client::builder().build().map_err(|e| format!("Error inicializando cliente TLS: {}", e))?` y almacenarlo con `let _ = PROXY_CLIENT.set(built.clone());`.
  3. **`src-tauri/src/main.rs` — Hook de pánico y arranque `fn main()` (líneas `11952-11995`):**
     - En la primera línea de `fn main()`, llamar `ensure_rustls_crypto_provider();`.
     - Instalar `install_crash_panic_hook()` al inicio de `fn main()` (preservando el hook previo) que ante cualquier `panic` escriba una línea append-only con timestamp ISO (`iso_utc_from_ms(now_millis())`), nombre del hilo, ubicación (`file:line:col`) y mensaje en `%APPDATA%\com.eliana.pos\eliana_boot_crash.log` (resolviendo `std::env::var_os("APPDATA")` → `PathBuf::from(appdata).join("com.eliana.pos").join("eliana_boot_crash.log")`, con fallback a `std::env::temp_dir().join("eliana_boot_crash.log")`).
- **Riesgos de regresión:** Ninguno sobre `LanStore :4545`, SQLite `LocalPosDb`, impresión `winspool_native` ni `tauri-plugin-updater` (`updater.rs:579` comprueba `CryptoProvider::get_default().is_none()` antes de instalar `ring`, siendo 100% compatible).
- **3 pasos de verificación:**
  1. `cargo check --manifest-path src-tauri/Cargo.toml` sin errores ni warnings nuevos.
  2. Agregar y correr un `#[test] fn desktop_http_proxy_builds_tls_client_without_updater_init()` en `src-tauri/src/main.rs` que llame `ensure_rustls_crypto_provider()` + `reqwest::Client::builder().build().expect("TLS client")` y pase con `cargo test --manifest-path src-tauri/Cargo.toml desktop_http_proxy_builds_tls_client`.
  3. Confirmar en `git diff src-tauri/Cargo.lock` que no se alteraron versiones mayores ni se introdujo `aws-lc-rs`.

---

### Sub-tarea 2.2 — Capa Puente IPC y Cliente HTTP: Timeouts duros en `invoke` de arranque y manejo `HTTP 402`

- **Objetivo:** Garantizar matemáticamente en TypeScript que ningún comando IPC de Tauri (`desktop_http_proxy`, `get_app_version`, `check_app_update`, `load_terminal_binding_disk`, `get_local_ip`) pueda dejar una promesa `pending` de por vida si el backend nativo tarda o falla.
- **Archivos exactos a tocar:**
  - `[MODIFICAR]` `lib/posApiClient.ts`
  - `[MODIFICAR]` `lib/posHardwareBridge.ts`
  - `[MODIFICAR]` `lib/terminalIdentity.ts`
- **Cambios precisos por archivo:**
  1. **`lib/posApiClient.ts` (`invokeDesktopHttpProxy`, líneas `908-950`, e `isRetriableCloudOutageError`, líneas `1076-1091`):**
     - En `invokeDesktopHttpProxy`: envolver `invokeFn('desktop_http_proxy', ...)` en un `Promise.race` con un `setTimeout` de `Math.max(1500, timeoutMs + 1200)` ms (limpiando el timer en `finally`); si vence el timer o rechaza, retornar `null` para que `posFetch` relance limpiamente el error de red original en tiempo acotado.
     - En `isRetriableCloudOutageError`: tratar `httpStatus === 402` sin `code` de negocio JSON (ej. `DEPLOYMENT_DISABLED` texto plano de Vercel) igual que `502/503/504`, permitiendo conmutación inmediata a circuito abierto / modo local sin bloquear al cajero.
  2. **`lib/posHardwareBridge.ts` (`invokeTauri`, líneas `119-136`, `getDesktopAppVersion` línea `615`, `checkDesktopBinaryUpdate` línea `621`):**
     - Añadir parámetro opcional `timeoutMs?: number` a `invokeTauri<T>(cmd, args, opts?: { timeoutMs?: number })` con `Promise.race` y limpieza de `clearTimeout`.
     - Pasar `{ timeoutMs: 2000 }` en `getDesktopAppVersion()` y `{ timeoutMs: 8000 }` en `checkDesktopBinaryUpdate()`.
  3. **`lib/terminalIdentity.ts` (`getLocalIpAddress` línea `47` y `loadTerminalBinding` línea `92`):**
     - Añadir helper local `withInvokeTimeout<T>(promise: Promise<T>, ms: number)` (`1500 ms` en `getLocalIpAddress` con fallback `'WEB'`, y `2000 ms` en `load_terminal_binding_disk` con fallback `null`).
- **Riesgos de regresión:** Ninguno; los comandos de impresión o respaldos pesados conservan `invokeTauri` sin timeout corto, acotando únicamente sondas HTTP e identidad/updater de arranque.
- **3 pasos de verificación:**
  1. `npm run typecheck` en verde (`0` errores TS).
  2. Prueba unitaria simulando `window.__TAURI_INTERNALS__.invoke = () => new Promise(() => {})` verificando que `posFetch('/api/pos/cajas', { timeoutMs: 1200 })` rechaza en `< 3000 ms` en vez de colgarse.
  3. Verificar que `getDesktopAppVersion()` retorna `'1.0.0'` en `<= 2100 ms` cuando `invoke` queda colgado.

---

### Sub-tarea 2.3 — Capa UI React Arranque: Hidratación local en `<50 ms`, desacople de `checkUpdates` y eliminación del `return null` huérfano en `ElianaBootSplash`

- **Objetivo:** Erradicar cualquier posibilidad de que `DesktopAuthGate` renderice `null` cuando la red o el updater tarden más de `3.2 s`, hidratando sesión/terminal local al instante y moviendo `checkUpdates()` a background no bloqueante.
- **Archivos exactos a tocar:**
  - `[MODIFICAR]` `components/brand/ElianaBootSplash.tsx`
  - `[MODIFICAR]` `pos-desktop/main.tsx`
  - `[MODIFICAR]` `components/pos/PosFirstTimeTerminalWizard.tsx`
- **Cambios precisos por archivo:**
  1. **`components/brand/ElianaBootSplash.tsx` (líneas `39-75`):**
     - Conservar intactos los tiempos `minDurationMs = 950`, `maxWaitMs = 3200` y el fade-out de `320 ms` cuando `ready || forceReady` se cumple.
     - **Seguridad anti-blanco en línea `61`:** si `gone === true` pero el padre por cualquier razón aún lo renderiza como hijo único con `ready === false` (ej. un consumidor externo que aún no desmontó el splash), mantener un fallback visual mínimo con `<ElianaBrandLogo theme="light" size="xl" />` o, coordinadamente con `DesktopAuthGate`, renderizar el splash como **overlay** sobre la pantalla ya hidratada (igual que `ComanderoMobileApp.tsx:2325`). Para no romper consumidores que usan `{!bootSplashDone && <ElianaBootSplash ... />}` (donde `gone === true` retorna `null` durante el micro-tick previo a `setBootSplashDone(true)`), agregar prop opcional `keepAliveWhileNotReady?: boolean` (por defecto `false`) o asegurar en `DesktopAuthGate` que la condición de render sea `if (!bootSplashDone)` con hidratación local previa garantizada.
  2. **`pos-desktop/main.tsx` (`DesktopAuthGate`, líneas `168-318`, `660-670` y `1075-1102`):**
     - **Fase A síncrona/local inmediata (`< 50 ms`) al inicio de `bootstrap()`:**
       - Leer `loadedCfg = loadElianaPosConfig()`, `binding = await loadTerminalBinding()`, `cached = getCachedOfflineSession()`, `token = getStoredDesktopToken()`.
       - Aplicar **inmediatamente** `setPosConfig(loadedCfg)`, `setTerminalBinding(binding)`, `setServerUrl(getApiBaseUrl())`, `void syncLanNodeConfigToRust(loadedCfg)` y, si `cached && token`, `setSession(cached)` + `setViewMode(...)`.
       - De esta forma, en `< 50 ms` React ya tiene todo el estado necesario para pintar `PosAppShell`, `ElianaDesktopHub`, `ElianaLoginSurface` o `PosFirstTimeTerminalWizard` incluso sin red.
     - **Fase B validación online de binding acotada (`<= 2200 ms`):**
       - Ejecutar la verificación `posFetch('/api/pos/cajas?...', { timeoutMs: 2000 })` envuelta en un `Promise.race` de `2200 ms` máximo; si responde `bound === false`, limpiar binding; si actualiza IP/rol, refrescar `setTerminalBinding` y `setPosConfig`.
       - **Inmediatamente al terminar o vencer esos `2200 ms` (y respaldado además por un watchdog duro `setTimeout(() => { if (active) setChecking(false); }, 2800)`), ejecutar `setChecking(false)`**.
     - **Fase C verificación de actualizaciones 100% en background (no bloquea `setChecking(false)`):**
       - Lanzar `void (async () => { ... getDesktopAppVersion() ... checkUpdates(...) ... reintentos 6s/20s ... })()` **sin bloquear** el cierre del splash inicial. `<PosUpdateActionButton />` ya es 100% reactivo en todas las vistas (`Wizard`, `Standby`, `Login`, `Hub`, `OpenShiftGate`, `WaiterPinGate`, `PosAppShell`), por lo que aparecerá en vivo apenas `checkUpdates` resuelva.
     - **Corrección de la compuerta de splash (`línea 660`):**
       - Cambiar `if (checking || !bootSplashDone)` por `if (!bootSplashDone)` (pasando `ready={!checking}` a `<ElianaBootSplash>`). Así, si `checking` termina en `< 950 ms`, el splash dura `950 ms` y abre la app; si la red tarda `2.2 s`, el splash espera hasta `2.2 s` y abre la app; y si el watchdog `maxWaitMs = 3200` de `ElianaBootSplash` dispara `onFinished={() => setBootSplashDone(true)}`, **`!bootSplashDone` pasa a `false` en ese mismo instante y `DesktopAuthGate` renderiza de inmediato la pantalla operativa ya hidratada en la Fase A (cero ticks retornando `null`)**.
     - **Señalización al guardián pre-React (`pos-desktop/index.html`):**
       - Declarar helper `markDesktopBootStage(stage: string, mounted?: boolean)` que actualice `window.__ELIANA_BOOT_STAGE__`, anexe entrada a `window.__ELIANA_BOOT_LOG__` y marque `window.__ELIANA_REACT_MOUNTED__ = true` dentro de un `useEffect` de `DesktopAppRoot` y al finalizar `DesktopAuthGate` (`bootSplashDone === true`).
     - En `DesktopRootErrorBoundary.render()` (`línea 997`): agregar atributo `data-eliana-error-boundary="true"` al contenedor raíz para que el watchdog de `index.html` reconozca si el ErrorBoundary de React ya está visible.
  3. **`components/pos/PosFirstTimeTerminalWizard.tsx` (líneas `24, 96-106, 224-232`):**
     - Importar `parseJsonSafe` desde `@/lib/posApiClient`.
     - Reemplazar `const data = await res.json();` por `const parsed = await parseJsonSafe<...>(res);` mostrando un mensaje claro en español (`Servidor ELIANA no disponible temporalmente (HTTP ${res.status}). Verifica la conexión o usa el respaldo en red local.`) en lugar de `Unexpected token 'P', "Payment Required"`.
- **Riesgos de regresión:** Ninguno sobre `WP-UPD-01` (el botón `Actualizar vX.Y.Z` sigue recibiendo `hasPendingDesktopUpdate` en las 9 superficies y reintentando a `6 s`, `20 s` y evento `'online'`). Tampoco altera el flujo de Comandero Web/APK.
- **3 pasos de verificación:**
  1. `npm run typecheck` sin errores.
  2. En `tests/posDesktopBootSmoke.test.tsx`, test con fake timers avanzando `4000 ms` mientras `posFetch` nunca resuelve: `#root` jamás queda vacío y renderiza `ElianaLoginSurface` / `PosAppShell` / `PosFirstTimeTerminalWizard`.
  3. Verificar que ante `HTTP 402 Payment Required` texto plano, `PosFirstTimeTerminalWizard` muestra el mensaje limpio en español sin `Unexpected token 'P'`.

---

### Sub-tarea 2.4 — Blindaje Pre-React DOM Puro en `pos-desktop/index.html`

- **Objetivo:** Garantizar que si en el futuro ocurre cualquier error top-level antes de montar React (chunk corrupto, error de sintaxis/import, WebView2 antiguo) o si `#root` quedara vacío tras `7.5 s`, la ventana muestre un panel de diagnóstico y recuperación en HTML/CSS puro en lugar de quedarse en blanco.
- **Archivos exactos a tocar:**
  - `[MODIFICAR]` `pos-desktop/index.html`
- **Cambios precisos por archivo:**
  1. Antes de `<script type="module" src="/main.tsx"></script>` en `pos-desktop/index.html`, insertar un `<script>` inline autónomo (cero imports, ES2019 compatible con cualquier WebView2) que:
     - Inicialice `window.__ELIANA_BOOT_LOG__ = []`, `window.__ELIANA_BOOT_STAGE__ = 'html-init'`, `window.__ELIANA_REACT_MOUNTED__ = false`.
     - Escuche `window.addEventListener('error', ..., true)` (capturando tanto errores JS top-level como `<script>` fallidos) y `window.addEventListener('unhandledrejection', ...)`: si `!window.__ELIANA_REACT_MOUNTED__`, registre el error en `__ELIANA_BOOT_LOG__` y pinte de inmediato el panel DOM de emergencia en `#root`.
     - Programe un watchdog `setTimeout(..., 7500)`: si transcurridos `7.5 s` `!window.__ELIANA_REACT_MOUNTED__` **o** (`#root.children.length === 0` y no existe `[data-eliana-error-boundary="true"]`), pinte el panel DOM de emergencia mostrando:
       - Título: `Diagnóstico de Arranque — ELIANA POS Desktop`
       - Última etapa alcanzada (`window.__ELIANA_BOOT_STAGE__`) y detalle de errores capturados (`__ELIANA_BOOT_LOG__`).
       - Botón **Reintentar** (`window.location.reload()`).
       - Botón **Limpiar caché de interfaz y recargar** (elimina únicamente claves UI/sesión `eliana_desktop_auth_token_v1`, `eliana_cached_session_v1`, `eliana_pos_ticket_nav_mode`, `eliana_synced_web_modules_v1`, `eliana_pos_cashier_ticket_filter_v1`, `eliana_pos_ui_scale_v1`, **preservando intactos** `eliana_pos_terminal_binding_v1`, `eliana_pos_snapshot_v1`, `eliana_pos_offline_queue_v1` y SQLite `eliana_pos_local.db`).
       - Botón **Cerrar aplicativo** (invoca `window.__TAURI_INTERNALS__?.invoke?.('allow_close_app')` o `window.close()`).
- **Riesgos de regresión:** Ninguno; `tauri.conf.json:27` tiene `"csp": null`, y cuando React monta normalmente (`window.__ELIANA_REACT_MOUNTED__ = true` y `#root.children.length > 0`) el watchdog de `7.5 s` es un no-op de `0 ms`.
- **3 pasos de verificación:**
  1. `npm run pos:build:ui` genera `src-tauri/dist/index.html` conservando el `<script>` pre-React antes del `<script type="module" crossorigin src="/assets/index-*.js">`.
  2. En Playwright sobre `src-tauri/dist`, bloquear `/assets/index-*.js` (o inyectar `throw new Error('TopLevelBoom')`) y confirmar que aparece `Diagnóstico de Arranque — ELIANA POS Desktop` con el mensaje `TopLevelBoom` y los 3 botones operativos.
  3. En arranque normal sobre `src-tauri/dist`, esperar `8000 ms` y confirmar que el panel de emergencia **no** aparece y `window.__ELIANA_REACT_MOUNTED__ === true`.

---

### Sub-tarea 2.5 — Pruebas Reales sobre el Bundle Compilado (`src-tauri/dist`) y Compuertas de Cierre

- **Objetivo:** Validar de punta a punta la corrección sobre el bundle real compilado con Vite (`src-tauri/dist`) en Chromium/Playwright bajo `http://tauri.localhost/` y dejar cubiertos los tests unitarios TS y Rust.
- **Archivos exactos a tocar:**
  - `[MODIFICAR]` `tests/posDesktopBootSmoke.test.tsx`
  - `[NUEVO]` `e2e/pos-desktop-dist-boot.spec.ts` (o prueba de integración sobre `src-tauri/dist` ejecutable con Playwright)
  - *(Regeneración de artefactos UI)* `src-tauri/dist/*` vía `npm run pos:build:ui`
- **Cambios precisos por archivo:**
  1. **`tests/posDesktopBootSmoke.test.tsx`:**
     - Agregar pruebas de runtime real (montando en DOM o validando `ElianaBootSplash` + `DesktopAuthGate` con timers simulados `> 3600 ms` cuando `posFetch` / `invoke` quedan pendientes eternamente) que aseguren que **nunca** se produce un árbol vacío (`null`) después de `maxWaitMs`.
     - Agregar prueba de `invokeDesktopHttpProxy` con `invoke` colgado verificando liberación por timeout JS.
  2. **`e2e/pos-desktop-dist-boot.spec.ts`:**
     - Servir `src-tauri/dist` interceptando `http://tauri.localhost/**` en Playwright y verificar 3 escenarios reales contra el bundle minificado de producción:
       1. **IPC `desktop_http_proxy` colgado (`new Promise(() => {})`) + `check_app_update` colgado:** a `T = 500 ms` muestra logo, y a `T = 4000 ms` y `T = 8000 ms` `#root.children.length > 0` mostrando Login / POS / Wizard (jamás pantalla blanca).
       2. **Servidor nube respondiendo `HTTP 402 Payment Required` texto plano + sesión `OPERATIVO_POS` cacheada:** entra directo a `PosAppShell` en `Modo local` sin pantalla blanca ni crash JSON.
       3. **Fallo top-level del bundle JS:** el guardián pre-React de `index.html` renderiza el panel `Diagnóstico de Arranque — ELIANA POS Desktop` con el error capturado.
  3. **Compuertas obligatorias de cierre:**
     - `npm run typecheck`
     - `npx vitest run tests/posDesktopBootSmoke.test.tsx`
     - `npm run pos:build:ui`
     - `npx playwright test e2e/pos-desktop-dist-boot.spec.ts`
     - `cargo test --manifest-path src-tauri/Cargo.toml desktop_http_proxy_builds_tls_client` y `cargo check --manifest-path src-tauri/Cargo.toml`
- **Riesgos de regresión:** Ninguno; la spec E2E sirve `src-tauri/dist` en memoria mediante `page.route('http://tauri.localhost/**')` sin requerir levantar `next dev`.
- **3 pasos de verificación:**
  1. Todas las compuertas (`tsc --noEmit`, `vitest`, `pos:build:ui`, `playwright`, `cargo test` / `cargo check`) terminan con código `0`.
  2. Verificar que `src-tauri/dist/index.html` referencia los nuevos hashes de `src-tauri/dist/assets/` recién compilados.
  3. Al compilar `npm run pos:build`, abrir `la-finca-pos.exe` y confirmar transición limpia `Logo (< 2.5 s) → Interfaz operativa` y escritura actualizada de `%APPDATA%\com.eliana.pos\lan_node_config.json` sin crear `eliana_boot_crash.log`.

---

## 4. Resumen de Impacto y Cumplimiento de Reglas del Workspace

- **Archivos a modificar en `WP-BOOT-FIX-02`:**
  1. `src-tauri/Cargo.toml` (`+1` línea: dependencia explícita `rustls` con `ring` ya existente en `Cargo.lock`).
  2. `src-tauri/src/main.rs` (`ensure_rustls_crypto_provider`, `install_crash_panic_hook` y blindaje de `desktop_http_proxy` + 1 test Rust).
  3. `lib/posApiClient.ts` (`Promise.race` timeout en `invokeDesktopHttpProxy` + `402` no-JSON en `isRetriableCloudOutageError`).
  4. `lib/posHardwareBridge.ts` (`timeoutMs` opcional en `invokeTauri` aplicado a `getDesktopAppVersion` y `checkDesktopBinaryUpdate`).
  5. `lib/terminalIdentity.ts` (timeout defensivo en `getLocalIpAddress` y `loadTerminalBinding`).
  6. `components/brand/ElianaBootSplash.tsx` + `pos-desktop/main.tsx` + `components/pos/PosFirstTimeTerminalWizard.tsx` (hidratación local inmediata, `checkUpdates` no bloqueante, eliminación del estado huérfano `checking && bootSplashDone` que retornaba `null`, y `parseJsonSafe` en Wizard).
  7. `pos-desktop/index.html` (guardián y diagnóstico DOM puro pre-React).
  8. `tests/posDesktopBootSmoke.test.tsx` + `e2e/pos-desktop-dist-boot.spec.ts` (validación sobre fuentes y sobre bundle compilado `src-tauri/dist`).
- **Invariantes protegidos:** Cero cambios en cálculos de Impoconsumo (`lib/impoconsumoCalculator.ts`), arqueos X/Z (`lib/posCashCloseCore.ts`), matriz RBAC (`lib/rbacPermissions.ts`), base de datos SQLite (`eliana_pos_local.db`) ni migraciones/RPCs de Supabase.
- **Integración al flujo actual:** Cero pantallas, rutas o modales duplicados; todo se integra sobre `pos-desktop/index.html`, `DesktopAuthGate`, `ElianaBootSplash` y `PosFirstTimeTerminalWizard` existentes.

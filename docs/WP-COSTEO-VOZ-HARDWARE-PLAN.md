# Plan Quirúrgico de Auditoría y Diseño — `WP-COSTEO-VOZ-03` (Manos Libres Bluetooth, Bolsillo & Estación Fija)

- **Estado:** Auditoría completada en modo **SOLO LECTURA** (`0` archivos de código fuente editados).
- **Alcance:** Soporte nativo Android (`comandero-apk/` + `android/`) para **Costeo por Voz Manos Libres** con celular en bolsillo / pantalla bloqueada (`Foreground Service`), enrutamiento **Bluetooth SCO** (micrófono CVC de diadema + fallback a celular), auto-anuncio al conectar diadema, respaldo por botón físico `Play/Pause` (`MediaSession`), TTS nativo `es-CO` `$0` anti-eco, cola offline en `IndexedDB` para cuarto frío, y evaluación/integración mínima aislada de atajo global opcional (`MediaPlayPause` / `F9` pedal USB) en Escritorio Windows (`src-tauri/`).
- **Base de Datos / Migraciones:** **`0-SQL`** (reutiliza `POST /api/costeo-diario` con `idempotency_key` y `POST /api/costeo-diario/voz` de `WP-COSTEO-VOZ-01..02`).

---

## 0. Zona Congelada (Invariantes Intocables)

Queda **estrictamente prohibido** tocar, importar o alterar cualquiera de los siguientes módulos o flujos:

- **Servidor y Base Local POS:** `LanStore :4545` (toda la lógica HTTP/estado de `LanStore` en `src-tauri/src/main.rs`), `src-tauri/src/local_db.rs`.
- **Periféricos POS:** `src-tauri/src/winspool_native.rs`, `read_scale_weight` (lectura serial `COMx` en `src-tauri/src/main.rs`), `lib/posHardwareBridge.ts`, `lib/posPeripheralManager.ts`, cola/impresión térmica ESC/POS.
- **UI de Caja y Comandas:** `components/pos/PosAppShell.tsx`, `components/comandero/*` (`ComanderoMobileApp.tsx`, `ComanderoTablesScreen.tsx`, `ComanderoOrderScreen.tsx`, `ComanderoPinScreen.tsx`), `lib/comanderoLanClient.ts`.
- **Seguridad y Esquema SQL:** `middleware.ts`, `lib/rbacPermissions.ts`, `supabase/migrations/*` (**`0-SQL`**).

---

## 1. Hallazgos de Auditoría Real (`archivo + línea`)

### 1.1. Móvil Android (`comandero-apk/` + `android/`)
1. **Punto de montaje limpio sin tocar Meseros (`comandero-apk/main.tsx:1-10`):**
   - Actualmente renderiza `<ComanderoMobileApp />` directo en `#root`. Al envolverlo en un selector raíz ligero en `comandero-apk/main.tsx`, el modo por defecto (`'COMANDERO'`) mantiene `<ComanderoMobileApp />` **100% intacto (`0` líneas editadas en `components/comandero/*`)** y el modo `'COSTEO_VOZ'` desmonta por completo el árbol de mesas/polling `:4545` antes de montar la vista limpia de Costeo por Voz.
2. **SDK y Configuración Capacitor (`android/variables.gradle:1-16`, `android/app/build.gradle:9-24`, `capacitor.config.ts:1-13`, `package.json:27-39`):**
   - `minSdkVersion = 24` (Android 7.0), `compileSdkVersion = 36`, `targetSdkVersion = 36` (Android 15/16), `applicationId = "com.elianapos.comandero"`, Capacitor `^9.0.0`.
   - **Implicación crítica API 34–36 (`targetSdkVersion = 36`):** Android exige declarar explícitamente `foregroundServiceType="microphone|connectedDevice"` y sus permisos específicos, iniciar el `ForegroundService` con la `Activity` visible tras conceder `RECORD_AUDIO` + `BLUETOOTH_CONNECT`, y usar `AudioManager.setCommunicationDevice(...)` en API `>= 31` con fallback `startBluetoothSco()` en API `24..30`.
   - `capacitor.config.ts:7-10` define `androidScheme: 'http'` (`origin = http://localhost`), el cual **ya está autorizado** en CORS de `middleware.ts:53-59`.
3. **Manifiesto y `MainActivity` actuales (`android/app/src/main/AndroidManifest.xml:1-44`, `MainActivity.java:1-26`):**
   - `AndroidManifest.xml:41-42` solo declara `INTERNET` y `ACCESS_NETWORK_STATE`.
   - `MainActivity.java:10-25` extiende `BridgeActivity` aplicando únicamente `WindowInsets` (`systemBars | displayCutout`); permite registrar un plugin local Java (`registerPlugin(CosteoHandsFreePlugin.class)`) antes de `super.onCreate(savedInstanceState)` sin tocar plugins existentes.
4. **Autenticación y RBAC `0-Middleware-Diff` (`middleware.ts:136-156, 200-238`, `app/api/auth/login/route.ts:88-107, 199-205`):**
   - `POST /api/auth/login` es ruta pública (`middleware.ts:16`) y devuelve `{ user: { username, name, role, cargo, permissions }, token, offlineUsers }`.
   - `middleware.ts:143-150` acepta `Authorization: Bearer <token>` (sin depender de cookies cross-origin en WebView) y `middleware.ts:219-230` **ya autoriza** `/api/costeo-diario` y `/api/costeo-diario/voz` cuando `acceso_admin_total`, `acceso_costeo` o `acceso_ingreso_rapido` están activos (`ADMIN`, `GESTOR`, `BODEGA` y cargos de costos), bloqueando con `403` a meseros (`OPERATIVO_POS` solo con `acceso_comandas`).

### 1.2. Escritorio Windows (`src-tauri/`)
1. **Ventanas y Builder actual (`src-tauri/src/main.rs:11941-11986, 12078-12170`, `components/pos/ElianaDesktopHub.tsx:79`):**
   - El Hub abre Costeo Diario mediante `open_suite_module_window` con `module_key = "COSTEO_DIARIO"`, creando la ventana WebView2 con label determinístico **`suite_costeo_diario`** (`main.rs:11960`) sobre `WebviewUrl::External(parsed_url)` (`main.rs:11971`).
   - `PosAppShell` corre en la ventana `main` y utiliza `F1..F8`, `Shift+F5` (`CARTERA`), `Shift+F9` (`CLIENTES` — `PROJECT_CONTEXT.md` §4.8), `F10` y `F12`. La tecla **`F9` pura (sin modificadores)** —estándar de fábrica en pedales USB HID de 1 interruptor— y **`MediaPlayPause`** no son usadas por `PosAppShell` ni por `costeoPosKeyboardEngine.ts` (`F4`, `F5`, `Espacio`, `Enter`, `Supr`, `Esc`).
2. **Evaluación de Aislamiento en Tauri 2.0:**
   - Registrar un atajo global permanente al arranque de `main.rs` secuestraría el botón Play/Pause del sistema operativo cuando Costeo ni siquiera está abierto.
   - **Diseño óptimo de mínimo impacto:** Módulo aislado `src-tauri/src/costeo_voice_hotkey.rs` con `tauri-plugin-global-shortcut = "2"` **desactivado por defecto (`enabled = false`)**, que registra `F9` o `MediaPlayPause` **únicamente** mientras exista la ventana `suite_costeo_diario` y el usuario haya habilitado el disparador hardware, despachando el evento exclusivamente a `suite_costeo_diario` vía `win.eval(...)` (compatible con `WebviewUrl::External` sin abrir ACLs remotas en `capabilities/default.json`) y ejecutando `unregister_all()` automático en `WindowEvent::Destroyed` de `suite_costeo_diario`.

---

## 2. Dependencias Exactas (Capacitor / Android / Tauri)

### 2.1. NPM (`package.json`)
| Paquete | Versión Exacta | Tipo | Propósito |
| :--- | :--- | :--- | :--- |
| `@capacitor-community/text-to-speech` | `^9.0.1` | `dependencies` | TTS nativo Android (`TextToSpeech`, `es-CO`, `$0`), verificado con `peerDependencies: { "@capacitor/core": ">=9.0.0" }`. |

*(Cero paquetes NPM adicionales requeridos para Wake Word, SCO, Foreground Service, MediaSession o IndexedDB: se implementan con APIs nativas del SDK Android y Web IndexedDB estándar para mantener el APK liviano y `0` costos de licencia por dispositivo).*

### 2.2. Android Gradle (`android/app/build.gradle`)
| Artefacto Maven | Versión Exacta | Propósito |
| :--- | :--- | :--- |
| `androidx.media:media` | `1.7.0` | `MediaSessionCompat` y `PlaybackStateCompat` para captura universal del botón físico Play/Pause / Hook de diademas Bluetooth en Android 7..16 (`API 24..36`) con pantalla bloqueada. |

### 2.3. Rust / Tauri (`src-tauri/Cargo.toml`)
| Crate | Versión Exacta | Propósito |
| :--- | :--- | :--- |
| `tauri-plugin-global-shortcut` | `"2"` | Captura opcional opt-in de `MediaPlayPause` o `F9` (pedal USB) en Windows Desktop, aislada en `src-tauri/src/costeo_voice_hotkey.rs`. |

---

## 3. Permisos Android Exactos (`AndroidManifest.xml` + Runtime `API 24..36`)

```xml
<!-- Audio y enrutamiento Bluetooth SCO (micrófono CVC de diadema) -->
<uses-permission android:name="android.permission.RECORD_AUDIO" />
<uses-permission android:name="android.permission.MODIFY_AUDIO_SETTINGS" />

<!-- Bluetooth clásico API 24..30 y permiso runtime Android 12+ (API 31..36) -->
<uses-permission android:name="android.permission.BLUETOOTH" android:maxSdkVersion="30" />
<uses-permission android:name="android.permission.BLUETOOTH_ADMIN" android:maxSdkVersion="30" />
<uses-permission
    android:name="android.permission.BLUETOOTH_CONNECT"
    android:usesPermissionFlags="neverForLocation" />

<!-- Operación en bolsillo con pantalla bloqueada y notificación persistente FGS (API 34..36) -->
<uses-permission android:name="android.permission.WAKE_LOCK" />
<uses-permission android:name="android.permission.FOREGROUND_SERVICE" />
<uses-permission android:name="android.permission.FOREGROUND_SERVICE_MICROPHONE" />
<uses-permission android:name="android.permission.FOREGROUND_SERVICE_CONNECTED_DEVICE" />
<uses-permission android:name="android.permission.POST_NOTIFICATIONS" />
```

**Componentes nativos adicionales dentro de `<application>` en `android/app/src/main/AndroidManifest.xml`:**
```xml
<service
    android:name=".voice.CosteoVoiceForegroundService"
    android:enabled="true"
    android:exported="false"
    android:foregroundServiceType="microphone|connectedDevice" />

<receiver
    android:name="androidx.media.session.MediaButtonReceiver"
    android:exported="true">
    <intent-filter>
        <action android:name="android.intent.action.MEDIA_BUTTON" />
    </intent-filter>
</receiver>
```

> **Regla de Privacidad y Cero Fricción para Meseros:** Ninguno de los permisos runtime (`RECORD_AUDIO`, `BLUETOOTH_CONNECT`, `POST_NOTIFICATIONS`) se solicita al abrir el APK en modo Comandero de Mesas; se solicitan **únicamente** cuando un usuario autenticado con permiso `acceso_costeo` / `BODEGA` / `ADMIN` entra a la vista de Costeo por Voz.

---

## 4. Lista Cerrada Exacta de Archivos (`WP-COSTEO-VOZ-03`)

### 4.1. Capa Nativa Android (`android/`)
1. `[MODIFICAR]` `android/app/build.gradle` *(añadir `implementation "androidx.media:media:1.7.0"`)*
2. `[MODIFICAR]` `android/app/src/main/AndroidManifest.xml` *(permisos sección 3 + `<service .voice.CosteoVoiceForegroundService>` + `MediaButtonReceiver`)*
3. `[MODIFICAR]` `android/app/src/main/java/com/elianapos/comandero/MainActivity.java` *(solo `registerPlugin(CosteoHandsFreePlugin.class)` antes de `super.onCreate`)*
4. `[NUEVO]` `android/app/src/main/java/com/elianapos/comandero/voice/BluetoothScoAudioRouter.java` *(gestor dual API 31+ `setCommunicationDevice(TYPE_BLUETOOTH_SCO)` y API 24..30 `startBluetoothSco()`, receptor `ACTION_CONNECTION_STATE_CHANGED` / `ACTION_ACL_CONNECTED` / `ACTION_ACL_DISCONNECTED` y fallback automático a mic/altavoz interno)*
5. `[NUEVO]` `android/app/src/main/java/com/elianapos/comandero/voice/CosteoVoiceForegroundService.java` *(Foreground Service `microphone|connectedDevice`, `PARTIAL_WAKE_LOCK` acotado a `4h`, `MediaSessionCompat` para botón físico Play/Pause de diadema, escucha local `"Oye Eliana"` con `SpeechRecognizer` en Main Looper, beeps `ToneGenerator` / PCM sobre canal SCO y `android.speech.tts.TextToSpeech` `es-CO` `USAGE_VOICE_COMMUNICATION` para hablar con pantalla apagada)*
6. `[NUEVO]` `android/app/src/main/java/com/elianapos/comandero/voice/CosteoHandsFreePlugin.java` *(Plugin Capacitor `@CapacitorPlugin(name = "CosteoHandsFree")`: métodos `startPocketSession`, `stopPocketSession`, `triggerManualTurn`, `speakScoSafe`, `getAudioRouteState`, `setActiveCosteoTab` y eventos `voiceTurnCaptured`, `wakeWordTriggered`, `headsetConnected`, `headsetDisconnected`, `mediaButtonPressed`, `serviceStateChanged`)*

### 4.2. Capa Móvil / Web / Offline (`comandero-apk/`, `lib/`, `components/costeo-diario/`)
7. `[MODIFICAR]` `package.json` *(agregar `@capacitor-community/text-to-speech: "^9.0.1"`)*
8. `[NUEVO]` `lib/costeoHandsFreeNativeBridge.ts` *(wrapper TypeScript tipado de `registerPlugin('CosteoHandsFree')` + `@capacitor-community/text-to-speech` con detección `Capacitor.isNativePlatform()` y degradación limpia en navegador)*
9. `[NUEVO]` `lib/costeoOfflineVoiceQueue.ts` *(motor `IndexedDB` `eliana_costeo_voice_offline_v1` sin React/Next: snapshot offline de `catalogo_insumos` + `preciosVigentes` + `offlineUsers`, cola FIFO `voice_outbox` para cuarto frío y drenaje single-flight idempotente al recuperar Wi-Fi)*
10. `[MODIFICAR]` `lib/costeoVoiceEngine.ts` *(agregar parser local determinístico `tryResolveOfflineCatalogDictation` para resolver dictados estándar contra `catalogo_insumos` en cuarto frío con `0` red y precios oficiales, preservando `[VOZ HH:mm:ss]` original)*
11. `[MODIFICAR]` `lib/costeoVoiceAudioController.ts` *(delegar `speak()` a `@capacitor-community/text-to-speech` / `CosteoHandsFree.speakScoSafe` cuando corre en Android nativo con cola anti-eco `120ms` en SCO / `260ms` en altavoz, y escuchar eventos hardware `eliana:costeo-hardware-trigger` + `navigator.mediaSession`)*
12. `[MODIFICAR]` `components/costeo-diario/CosteoVoiceAssistantBar.tsx` *(indicador compacto de ruta de audio/diadema, contador de cola offline `IndexedDB` con auto-sync al volver conexión y toggle opcional de disparador hardware F9 / Play-Pause en Desktop)*
13. `[NUEVO]` `components/costeo-diario/CosteoMobileVoiceScreen.tsx` *(vista móvil limpia exclusiva para roles `BODEGA` / `ADMIN` / `acceso_costeo`: login Bearer + offline SHA-256, 7 pestañas táctiles, switch `"Modo Bolsillo (Pantalla Bloqueada)"`, auto-anuncio Bluetooth al conectar diadema, feed cronológico `HH:mm:ss` y `Deshacer`)*
14. `[MODIFICAR]` `comandero-apk/main.tsx` *(switcher raíz de 2 modos mutuamente excluyentes: `'COMANDERO'` por defecto montando `<ComanderoMobileApp />` sin tocarlo, y `'COSTEO_VOZ'` montando `<CosteoMobileVoiceScreen />`)*

### 4.3. Escritorio Windows (`src-tauri/` — Cambio Mínimo y Aislado)
15. `[MODIFICAR]` `src-tauri/Cargo.toml` *(agregar `tauri-plugin-global-shortcut = "2"`)*
16. `[NUEVO]` `src-tauri/src/costeo_voice_hotkey.rs` *(estado `CosteoHotkeyState`, whitelist estricta `["F9", "MediaPlayPause"]`, registro/desregistro dinámico ligado al ciclo de vida de la ventana `suite_costeo_diario` y despacho `win.eval(...)` sin robar foco a `main`)*
17. `[MODIFICAR]` `src-tauri/src/main.rs` *(cambio quirúrgico `< 25` líneas: `mod costeo_voice_hotkey;`, `.plugin(tauri_plugin_global_shortcut::Builder::new().build())`, `.manage(CosteoHotkeyState::default())`, limpieza en `WindowEvent::Destroyed` si `window.label() == "suite_costeo_diario"` y comandos `configure_costeo_voice_shortcut` / `get_costeo_voice_shortcut_state`)*

### 4.4. Pruebas Automatizadas (`tests/`)
18. `[NUEVO]` `tests/costeo-offline-voice-queue.test.ts` *(pruebas unitarias Vitest de cola `IndexedDB` / memoria, parser offline de cuarto frío, preservación de `horaExacta` `America/Bogota`, deduplicación por `idempotency_key` y validación RBAC `acceso_costeo`)*

---

## 5. Diseño Técnico de Sub-sistemas Críticos

### 5.1. Separación Estricta Meseros vs Costeo en el APK (`comandero-apk/main.tsx`)
- `comandero-apk/main.tsx` mantiene `mode: 'COMANDERO' | 'COSTEO_VOZ'` (siempre inicia en `'COMANDERO'` salvo sesión activa explícita de Bodega).
- En `'COMANDERO'`, `<ComanderoMobileApp />` corre sin ninguna modificación; un botón discreto en esquina superior (`"Bodega · Voz"`, oculto si el mesero está editando una orden) permite abrir `'COSTEO_VOZ'`.
- Al cambiar a `'COSTEO_VOZ'`, React desmonta `<ComanderoMobileApp />` (deteniendo cualquier long-poll a `:4545`) y exige autenticación en `CosteoMobileVoiceScreen.tsx` contra `POST /api/auth/login` (o validación offline SHA-256 contra `offlineUsers` cacheados).
- **Gate RBAC:** Solo permite acceso si `role ∈ {'ADMIN', 'GESTOR', 'BODEGA'}` o `permissions.acceso_admin_total || permissions.acceso_costeo`. Cualquier PIN/usuario de mesero (`acceso_comandas: true, acceso_costeo: false`) es rechazado de inmediato y devuelto a `'COMANDERO'`.
- Al salir de `'COSTEO_VOZ'`, `CosteoHandsFreePlugin.stopPocketSession()` detiene el `ForegroundService`, libera `MediaSession`, cierra Bluetooth SCO (`MODE_NORMAL`) y regresa limpio a `'COMANDERO'`.

### 5.2. Bolsillo con Pantalla Bloqueada (`ForegroundService` + `"Oye Eliana"` + `MediaSession`)
1. **Ciclo de Vida en Bolsillo (`CosteoVoiceForegroundService.java`):**
   - Iniciado vía `ContextCompat.startForegroundService(...)` cuando el operario activa **"Modo Bolsillo"** con la pantalla encendida.
   - Publica notificación silenciosa (`IMPORTANCE_LOW`) mostrando la pestaña activa (`"Costeo Voz Activo · Pestaña: BODEGA"`) y acción rápida `"Detener"`.
   - Adquiere `PowerManager.PARTIAL_WAKE_LOCK` con timeout duro de seguridad (`4 horas`) para que la CPU no entre en Doze mientras el operario recorre bodega/cuarto frío con la pantalla apagada.
2. **Doble Disparador con Pantalla Apagada:**
   - **Voz (`"Oye Eliana"`):** `SpeechRecognizer` nativo en el `MainLooper` del servicio (`es-CO`, `EXTRA_PARTIAL_RESULTS = true`, `EXTRA_PREFER_OFFLINE = true` en `STANDBY_WAKE_WORD`). Evalúa localmente la expresión regular `\b(oye|hola|hey|ei)\s+eliana\b` sin tráfico de red; al detectarla reproduce beep ascendente por SCO y pasa a `ACTIVE_TURN` (corte por silencio VAD `2.25s`, auto-pausa tras `45s` de inactividad o comando *"Pausa / Terminé"*).
   - **Botón Físico de Diadema (`MediaSessionCompat`):** Mantiene sesión activa con `FLAG_HANDLES_MEDIA_BUTTONS | FLAG_HANDLES_TRANSPORT_CONTROLS` y pista PCM silenciosa (`gain = 0`) mientras Modo Bolsillo esté activo para que Android entregue `KEYCODE_MEDIA_PLAY_PAUSE`, `KEYCODE_MEDIA_PLAY`, `KEYCODE_MEDIA_PAUSE` y `KEYCODE_HEADSETHOOK` directamente al servicio incluso con pantalla bloqueada:
     - `1 toque` en `STANDBY` → abre turno inmediato (`ACTIVE_TURN`) con beep, sin exigir decir *"Oye Eliana"* (respaldo infalible frente a compresores de cuarto frío).
     - `1 toque` en `LISTENING` → cierra y procesa el turno de inmediato.
     - `1 toque` en `SPEAKING` → corta TTS y abre escucha inmediata.

### 5.3. Bluetooth SCO Obligatorio (Micrófono CVC) + Auto-Anuncio + Fallback
1. **Enrutamiento `BluetoothScoAudioRouter.java`:**
   - **API `>= 31` (Android 12–16):** `audioManager.setMode(AudioManager.MODE_IN_COMMUNICATION)` + selección del dispositivo `AudioDeviceInfo.TYPE_BLUETOOTH_SCO` (o `TYPE_BLE_HEADSET`) en `audioManager.getCommunicationDevices()` vía `audioManager.setCommunicationDevice(btDevice)`.
   - **API `24..30` (Android 7–11):** `audioManager.setMode(AudioManager.MODE_IN_COMMUNICATION)` + `audioManager.startBluetoothSco()` + espera de `AudioManager.SCO_AUDIO_STATE_CONNECTED` (timeout `1500ms`) + `audioManager.setBluetoothScoOn(true)`.
   - Garantiza que Android utilice el **micrófono boom con cancelación de ruido CVC** de la diadema (no el micrófono del celular dentro del bolsillo) y encamine beeps + TTS por el auricular HFP.
2. **Auto-Anuncio Auditivo al Conectar Diadema (`BluetoothHeadset.ACTION_CONNECTION_STATE_CHANGED` / `ACTION_ACL_CONNECTED`):**
   - Al pasar a `STATE_CONNECTED` y estabilizar SCO (`350ms`):
     - Si ya hay pestaña activa confirmada: habla por TTS `"Diadema conectada. Pestaña actual: [Pestaña]. Di un insumo o indica a cuál pestaña cambiar."` y abre escucha `ACTIVE_TURN`.
     - Si recién inicia jornada sin pestaña confirmada: habla `"Diadema conectada. ¿En cuál pestaña vas a registrar?"` y espera respuesta (*"Bodega"*, *"Apertura"*, *"Mermas"*, etc.).
3. **Fallback Automático sin Diadema:**
   - Si no hay diadema al iniciar o recibe `ACTION_ACL_DISCONNECTED` / `STATE_DISCONNECTED` en pleno conteo: ejecuta `clearCommunicationDevice()` / `stopBluetoothSco()`, vuelve a `MODE_NORMAL` (micrófono y altavoz integrados del celular), ajusta cola anti-eco a `260ms` y continúa sin abortar la sesión.

### 5.4. TTS Nativo `es-CO` Anti-Eco + Cola Offline `IndexedDB` (Cuarto Frío)
1. **TTS Nativo `$0` y Mutex Anti-Eco:**
   - Con pantalla encendida usa `@capacitor-community/text-to-speech` (`TextToSpeech.speak({ text, lang: 'es-CO', rate: 1.08, pitch: 1.0 })`); con pantalla bloqueada en bolsillo, `CosteoVoiceForegroundService` usa su motor nativo `android.speech.tts.TextToSpeech` (`AudioAttributes.USAGE_VOICE_COMMUNICATION`) para garantizar audio sobre Bluetooth SCO sin depender del ciclo de render del WebView.
   - **Bloqueo Anti-Eco:** `isSpeakingMutex = true` detiene `SpeechRecognizer` antes de hablar y solo lo reactiva `120ms` (SCO diadema) o `260ms` (altavoz celular) después de `onDone`/`onError` (+ watchdog `max(2000ms, texto.length * 85 + 1500)`).
2. **Resiliencia en Cuarto Frío (`lib/costeoOfflineVoiceQueue.ts` — `IndexedDB`):**
   - Al cargar la hoja con Wi-Fi, persiste en `IndexedDB` (`eliana_costeo_voice_offline_v1`) el snapshot de `catalogo_insumos` + `preciosVigentes` del día.
   - Si cae el Wi-Fi dentro del cuarto frío (`!navigator.onLine`, timeout `3.5s` o error de red):
     - **Ruta A — Dictado Estándar (`tryResolveOfflineCatalogDictation`):** Resuelve localmente en `<5ms` contra el snapshot de `catalogo_insumos` (precios oficiales, porciones a `Kg`, `SWITCH_TAB`, `UNDO_LAST`), sella `horaExacta = formatBogotaExactTime()` del instante real en cuarto frío (`[VOZ HH:mm:ss]`), encola el `BATCH_INSERT_POS` con `idempotency_key = "voz-off-<uuid>"` en `voice_outbox` y confirma por TTS *"Guardado sin red en [Pestaña]: [Insumo], [Cantidad]"*.
     - **Ruta B — Frase Compleja / Audio Diferido:** Si requiere NLU de Gemini, guarda `DEFERRED_TRANSCRIPT` / `DEFERRED_AUDIO` en `voice_outbox` con `fecha`, `activeTab` y `horaExacta` congelados, anunciando *"Sin Wi-Fi. Guardado en cola para procesar al salir."*
   - **Reconexión Single-Flight:** Al detectar `online` + `GET /api/health` (`200 OK`), drena `voice_outbox` en orden FIFO (`seq ASC`). Gracias a `ON CONFLICT (idempotency_key) DO NOTHING` en `BATCH_INSERT_POS` (`app/api/costeo-diario/route.ts`), reintentos por señal intermitente en la puerta del cuarto frío producen **`0` registros duplicados**.

### 5.5. Estación Fija Windows (`src-tauri/src/costeo_voice_hotkey.rs`)
- **Evaluación de Atajos:**
  - `F9` puro (sin `Shift`/`Ctrl`/`Alt`): **Compatible 100%** con pedales USB HID estándar; no colisiona con `Shift+F9` (`PosClientsModuleView`), `F4`, `F5`, `F10` ni `F12`.
  - `MediaPlayPause`: **Compatible 100%** con diademas Bluetooth conectadas al PC de oficina/bodega cuando se activa bajo demanda.
- **Mecanismo de Aislamiento:**
  - Desactivado al iniciar Tauri (`0` hooks globales en Windows cuando solo opera Caja POS).
  - Solo permite registrar `"F9"` o `"MediaPlayPause"` (cualquier otra tecla devuelve `Err("Atajo reservado por POS")` en Rust).
  - Solo despacha evento si `app.get_webview_window("suite_costeo_diario")` existe; inyecta `window.dispatchEvent(new CustomEvent('eliana:costeo-hardware-trigger', { detail: { shortcut, state } }))` directamente en `suite_costeo_diario` **sin cambiar el foco de ventana** (si hay una ventana `main` de Caja abierta en otro monitor o en primer plano, no pierde foco ni intercepta teclado alfanumérico/F-keys del cajero).
  - Al cerrarse `suite_costeo_diario` (`WindowEvent::Destroyed`), Rust ejecuta `app.global_shortcut().unregister_all()` automáticamente.

---

## 6. Matriz de Cero Impacto sobre Zona Congelada

| Subsistema Protegido | Archivos Congelados | Evidencia de Impacto `0` en `WP-COSTEO-VOZ-03` |
| :--- | :--- | :--- |
| **`LanStore :4545` & Sync POS** | `LanStore` en `src-tauri/src/main.rs`, `lib/posLanRouting.ts`, `lib/posOutboxSyncEngine.ts` | `0` líneas tocadas en `LanStore` ni en rutas `/lan/*`. La cola offline de voz usa `IndexedDB` independiente (`eliana_costeo_voice_offline_v1`) contra `/api/costeo-diario*`. |
| **SQLite Local POS** | `src-tauri/src/local_db.rs` | `0` líneas editadas. No se agregan tablas ni contadores a `eliana_pos_local.db`. |
| **Impresión Térmica ESC/POS** | `src-tauri/src/winspool_native.rs`, `lib/posHardwareBridge.ts`, `lib/posPeripheralManager.ts` | `0` líneas editadas. Ningún comando ni hilo de audio/hotkey toca sockets `:9100` ni Windows Spooler. |
| **Báscula Serial `COMx`** | `read_scale_weight` (`src-tauri/src/main.rs`), `serialport` | `0` líneas editadas. `tauri-plugin-global-shortcut` no abre ni sondea puertos COM. |
| **Caja Principal / Auxiliar UI** | `components/pos/PosAppShell.tsx` y atajos `F1..F8`, `Shift+F5`, `Shift+F9`, `F10`, `F12` | `0` líneas editadas en `PosAppShell.tsx`. En Rust se prohíben todas las teclas de Caja; solo `F9` puro o `MediaPlayPause` opt-in cuando `suite_costeo_diario` está abierta, sin robar foco. |
| **Flujo de Mesas/Comandas APK** | `components/comandero/*`, `lib/comanderoLanClient.ts` | `0` líneas editadas. Modo `'COMANDERO'` inicia por defecto sin montar `CosteoVoiceForegroundService`, sin pedir `RECORD_AUDIO`/`BLUETOOTH_CONNECT` y sin activar SCO. |
| **Base de Datos PostgreSQL** | `supabase/migrations/*`, `middleware.ts` | **`0-SQL`** y `0` líneas en `middleware.ts` (reutiliza `Authorization: Bearer` de `/api/auth/login` + `idempotency_key` + `[VOZ HH:mm:ss]` en `registros_costeo_cocina`). |

---

## 7. Gates de Compilación y Verificación (`WP-COSTEO-VOZ-03`)

1. **Gate TypeScript Estricto:**
   - `npm run typecheck` → **`0` errores** (`strict: true`, verificando `0` imports de React/Next en `lib/costeoOfflineVoiceQueue.ts` y `lib/costeoVoiceEngine.ts`).
2. **Gate Unitario (Vitest):**
   - `npx vitest run tests/costeo-voice-engine.test.ts tests/costeo-offline-voice-queue.test.ts tests/costeo-pos-keyboard.test.ts` → **100% PASS** (parser offline de cuarto frío con precios oficiales, cola FIFO idempotente, preservación de `HH:mm:ss` `America/Bogota`, arbitraje de teclado/F9 y bloqueo RBAC a meseros).
3. **Gate Rust / Tauri Desktop:**
   - `cargo test --manifest-path src-tauri/Cargo.toml` → **100% PASS** (incluyendo tests unitarios de `costeo_voice_hotkey.rs` validando rechazo de `F4`/`F5`/`Shift+F9`/`F12` y aceptación exclusiva de `F9` / `MediaPlayPause` + no-regresión de los tests existentes de `LanStore`).
   - `npm run pos:build:ui` → compilación limpia del bundle Desktop.
4. **Gate Android APK (Capacitor + Gradle Release):**
   - `npm run comandero:build:ui && npx cap sync android` → sincronización limpia de `@capacitor-community/text-to-speech` y assets Vite en `android/`.
   - `cd android && gradlew.bat assembleDebug` (o `npm run comandero:build:apk` para APK firmado V1+V2) → **`BUILD SUCCESSFUL`** sobre `compileSdk 36` / `minSdk 24` verificando compilación Java de `BluetoothScoAudioRouter`, `CosteoVoiceForegroundService` y `CosteoHandsFreePlugin`.
5. **Gate de Frontera (Zona Congelada):**
   - `git diff --name-only` verificando **`0` cambios** en `PosAppShell.tsx`, `components/comandero/*`, `lib/comanderoLanClient.ts`, `src-tauri/src/winspool_native.rs`, `src-tauri/src/local_db.rs`, `lib/posHardwareBridge.ts`, `middleware.ts` y `supabase/migrations/*`.

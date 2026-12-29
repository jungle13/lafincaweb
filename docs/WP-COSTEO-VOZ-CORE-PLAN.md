# Plan Quirúrgico de Auditoría y Diseño — `WP-COSTEO-VOZ-01` & `WP-COSTEO-VOZ-02`

- **Estado:** Auditoría completada en modo **SOLO LECTURA** (`0` archivos de código fuente editados).
- **Alcance:** Diseño e integración del **Asistente de Conteo y Costeo por Voz** en **Hoja Normal** (`/costeo-diario`) y **Conteo Rápido** (`/costeo-diario/pos`), con motor puro determinístico, precios oficiales de catálogo, sello de hora exacta `America/Bogota` (`HH:mm:ss`) con enfoque **`0-SQL`**, y 2 modos de captura (Barra Espaciadora *Sostenida* / *Al toque* + *100% Manos Libres* con `"Oye Eliana"`).
- **Base de Datos / Migraciones:** **`0-SQL`** (demostrado sobre `public.registros_costeo_cocina.created_at TIMESTAMPTZ`).

---

## 0. Zona Congelada (Invariantes Intocables)

Queda **estrictamente prohibido** tocar, importar o alterar cualquiera de los siguientes archivos, carpetas o subsistemas:

- `components/pos/PosAppShell.tsx`
- `components/comandero/*`
- `app/api/pos/*`
- `lib/posLanRouting.ts`
- `lib/posHardwareBridge.ts`
- `lib/posCashCloseCore.ts`
- `lib/posSplitBillingEngine.ts`
- `src-tauri/*`
- `middleware.ts` *(Nota de auditoría: `middleware.ts:39,233,241` ya autoriza `pathname.startsWith('/api/costeo-diario')` —incluyendo `/api/costeo-diario/voz`— para `ADMIN`, `GESTOR` y roles `BODEGA`/`OPERATIVO_POS` con `acceso_costeo` o `acceso_ingreso_rapido`; 0 cambios requeridos).*
- Lógica de impresoras térmicas ESC/POS y `supabase/migrations/*` (**`0-SQL`**).

---

## 1. Esquema Real Auditado de las 7 Pestañas y Tablas Involucradas

### 1.1. Tablas y Columnas Reales en PostgreSQL (`Supabase`)

1. **`public.registros_costeo_cocina`** *(Ledger transaccional de las 7 pestañas — `app/api/costeo-diario/route.ts:487-735, 1140-1410` y `20261206180000_...sql:496-501`)*:
   - `id` (`UUID`, PK)
   - `fecha` (`DATE`, `YYYY-MM-DD`, hoja contable destino)
   - `tipo` (`TEXT`: `'APERTURA' | 'TRASLADO' | 'DEVOLUCION' | 'CIERRE' | 'CONSUMO' | 'MERMA' | 'BODEGA_APERTURA' | 'BODEGA_CIERRE'`)
   - `insumo_id` (`UUID NULL` → FK `public.catalogo_insumos.id`; `NULL` cuando es plato de `productos_venta` en `CONSUMO`)
   - `nombre_insumo` (`TEXT`, nombre canónico resuelto contra `catalogo_insumos`)
   - `categoria` (`TEXT`: `'Verduras e Insumos' | 'Carnes y Proteínas' | 'Granos y Abarrotes' | 'Bebidas' | 'Desechables y Empaques' | 'Aseo y Limpieza' | 'Consumido del Catálogo de Insumos y Carne' | 'Consumido de Productos para la Venta'`)
   - `cantidad` (`NUMERIC`, cantidad convertida a unidad base oficial: `Kg`, `Und`, `Bolsa`, `Lts`, `Paq`)
   - `unidad` (`TEXT`, unidad base oficial)
   - `costo_unitario` (`NUMERIC`, costo oficial por unidad base en COP)
   - `valor_total` (`NUMERIC`, `ROUND(cantidad * costo_unitario)` en COP)
   - `observaciones` (`TEXT`, metadatos legibles: equivalencias `(10 Und · 350g/und)`, `Resp: ...`, `Motivo: ...`, sello `[VOZ HH:mm:ss]`)
   - `idempotency_key` (`TEXT NULL UNIQUE`, deduplicación atómica `ON CONFLICT (idempotency_key) DO NOTHING` en `BATCH_INSERT_POS`)
   - `factura_origen_numero` (`TEXT NULL`), `factura_origen_fecha` (`DATE NULL`), `factura_origen_proveedor` (`TEXT NULL`)
   - `created_at` (`TIMESTAMPTZ NOT NULL DEFAULT NOW()`, indexado por `idx_reg_costeo_cocina_fecha_tipo(fecha, tipo, created_at)`)

2. **`public.costeo_diario`** *(Cabecera resumen diario recalculada vía `rpc_sync_costeo_diario(p_fecha, p_pos_sales, p_titulo)` — `app/api/costeo-diario/route.ts:392-403, 777-792`)*:
   - `id`, `fecha` (`DATE`), `titulo` (`TEXT`), `pos_sales` (`NUMERIC`)
   - `costo_apertura`, `costo_bruto` (traslados), `devoluciones`, `costo_cierre`, `costo_consumos`, `costo_mermas`, `costo_neto`, `consumo_real`, `food_cost_porcentaje`

3. **`public.catalogo_insumos`** *(Fuente única de verdad de precios y gramajes — `app/api/costeo-diario/route.ts:413-416` y `app/api/catalogo/route.ts:36-78`)*:
   - `id`, `codigo`, `nombre`, `nombre_normalizado`, `categoria`, `subcategoria_id`, `unidad_medida`, `tipo_medida` / `medida_sistema`, `es_carne`, `peso_estandar_porcion_kg`, `costo_unitario_kg` / `costo_unitario_base`, `ultima_factura_numero`, `ultima_factura_fecha`, `ultima_factura_proveedor`, `activo`.
   - *(Para la pestaña `CONSUMOS`, se complementa en lectura con `public.productos_venta`: `id`, `codigo`, `nombre`, `unidad`, `precio_total`, `precio_neto`, `activo` para platos consumidos por personal).*

### 1.2. Matriz Canónica de Mapeo de las 7 Pestañas

| # | Pestaña Canónica (Voz / Alias hablados) | Key UI (`page.tsx` & `pos/page.tsx`) | `registros_costeo_cocina.tipo` (SQL) | `item.registros[].tipo` (UI DTO) | Columna Tablero `F5` | Impacto en Fórmula `consumo_real` |
| :- | :--- | :--- | :--- | :--- | :--- | :--- |
| **1** | **APERTURA** (*"apertura"*, *"cocina apertura"*, *"inventario inicial"*, *"amanece"*) | `COCINA_APERTURA` | `'APERTURA'` | `'INVENTARIO_INICIAL_COCINA'` | `COCINA_APERTURA` | `+ costoApertura` |
| **2** | **TRASLADOS** (*"traslados"*, *"bajada a cocina"*, *"bodega a cocina"*, *"movimientos"*) | `TRASLADOS` | `'TRASLADO'` | `'BODEGA_A_COCINA'` | `TRASLADOS` | `+ costoTraslados` (`costo_bruto`) |
| **3** | **DEVOLUCIONES** (*"devoluciones"*, *"devolución a bodega"*, *"sobrante a bodega"*) | `DEVOLUCIONES` | `'DEVOLUCION'` | `'DEVOLUCION_COCINA'` | `DEVOLUCIONES` | `- totalDevoluciones` |
| **4** | **CIERRE** (*"cierre"*, *"cocina cierre"*, *"cierre de cocina"*, *"quedó en cocina"*) | `COCINA_CIERRE` | `'CIERRE'` | `'COCINA_CIERRE'` | `COCINA_CIERRE` | `- costoCierre` |
| **5** | **CONSUMOS** (*"consumos"*, *"consumo personal"*, *"comida empleados"*) | `CONSUMOS` | `'CONSUMO'` | `'CONSUMO'` | `CONSUMOS` | `+ costoConsumos` (admite `catalogo_insumos` + `productos_venta` + `Resp:`) |
| **6** | **MERMAS** (*"mermas"*, *"dañado"*, *"vencido"*, *"baja"*, *"desperdicio"*) | `MERMAS` | `'MERMA'` | `'MERMA'` | `MERMAS` | `+ costoMermas` (admite `Motivo: Dañado/Vencido/Deteriorado`) |
| **7** | **BODEGA** (*"bodega"*, *"bodega general"*, *"inventario bodega"*, *"cierre bodega"*) | `BODEGA` | `'BODEGA_CIERRE'` *(lectura incluye `'BODEGA_APERTURA'`)* | `'BODEGA_CIERRE'` *(lectura incluye `'BODEGA_APERTURA'`)* | `BODEGA` | Control físico Bodega (aislado del Food Cost Cocina) |

---

## 2. Estrategia `0-SQL` de Hora Exacta (`America/Bogota` `HH:mm:ss`)

### 2.1. Diagnóstico del Estado Actual
- **En PostgreSQL:** `public.registros_costeo_cocina` **YA posee** `created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()` y `GET /api/costeo-diario` ordena por `.order('created_at', { ascending: true })` (`app/api/costeo-diario/route.ts:496`). **No falta ninguna columna SQL.**
- **Truncamiento actual en Backend (`app/api/costeo-diario/route.ts:682`):**
  Actualmente formatea `new Date(reg.created_at).toLocaleTimeString('es-CO', { hour: '2-digit', minute: '2-digit' })` sin `second: '2-digit'` ni `timeZone: 'America/Bogota'` explícito (en Vercel UTC producía hora UTC y sin segundos).
- **Truncamiento actual en Optimistic UI (`lib/costeoOptimisticEngine.ts:39-44`) y `app/costeo-diario/page.tsx:2811`:**
  `nowHoraLabel()` omite segundos y zona horaria explícita; en `pos/page.tsx:1633` sí se muestra `reg.hora`, pero en el tablero `F5` (`pos/page.tsx:1772`) y en el historial lateral de Hoja Normal (`page.tsx:6178`) no se renderizaba `reg.hora`.

### 2.2. Solución `0-SQL` Determinística (Doble Sello sin Migración)
1. **Helper puro `formatBogotaExactTime(input?: Date | string | number): string` en `lib/costeoVoiceEngine.ts` (reutilizado por `costeoOptimisticEngine.ts` y `app/api/costeo-diario/route.ts`):**
   - Usa `Intl.DateTimeFormat('en-GB', { timeZone: 'America/Bogota', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false })` → garantiza formato militar invariante **`HH:mm:ss`** (ej. `14:07:39`) tanto en navegador cliente como en Node.js / Vercel Serverless (UTC).
2. **Persistencia exacta del instante de captura (`0-SQL`):**
   - Al capturar un ítem (por voz o manual optimista), el motor sella `horaExacta = formatBogotaExactTime()` en el registro optimista inmediato (`<5ms`) y anexa de forma limpia en `observaciones` el marcador compacto `[HH:mm:ss]` (o `[VOZ HH:mm:ss]` cuando proviene del asistente de voz), además del `created_at` automático de PostgreSQL.
   - En `GET /api/costeo-diario` (`app/api/costeo-diario/route.ts:680-695`), `itemReg.hora` se resuelve con prioridad:
     1. Si `reg.observaciones` contiene `\[(VOZ\s+)?(\d{2}:\d{2}:\d{2})\]`, extrae ese `HH:mm:ss` exacto del momento de dictado (inmune a latencia de red).
     2. En su defecto, si existe `reg.created_at`, formatea `formatBogotaExactTime(reg.created_at)` en `America/Bogota` (`HH:mm:ss`) y expone además `createdAtIso: reg.created_at`.
3. **Visualización en Vivo en Ambas Vistas:**
   - **Feed en vivo del Asistente de Voz:** Muestra `HH:mm:ss` exacto en cada tarjeta/fila ingresada.
   - **`app/costeo-diario/pos/page.tsx`:** Muestra `HH:mm:ss` en Panel Paralelo (`L1633`) y en tarjetas de Tablero `F5` (`L1772`).
   - **`app/costeo-diario/page.tsx`:** Muestra badge monoespaciado `HH:mm:ss` en el Historial del Drawer de Insumo (`L6178`) y en el subtítulo del último registro de cada fila.

---

## 3. Diseño Atómico en 2 Paquetes (`WP-COSTEO-VOZ-01` y `WP-COSTEO-VOZ-02`)

---

### Paquete 1 — `WP-COSTEO-VOZ-01`: Motor Puro de Costeo por Voz + Endpoint Gemini (`gemini-2.5-flash-lite`)

#### Objetivo
Construir el motor puro `lib/costeoVoiceEngine.ts` (`0` imports de React/Next) para resolución determinística de intenciones, matching contra catálogo oficial, conversión multi-unidad, cálculo de costos reales y gestión de historial `UNDO`/`CORRECT`/`READ_LAST`, junto con el endpoint `POST /api/costeo-diario/voz` sobre `@google/generative-ai` (`gemini-2.5-flash-lite`, `responseMimeType: 'application/json'`), compatible con Free Tier.

#### Lista Cerrada de Archivos del Paquete 1
1. `[NUEVO]` `lib/costeoVoiceEngine.ts`
2. `[NUEVO]` `app/api/costeo-diario/voz/route.ts`
3. `[MODIFICAR]` `lib/costeoOptimisticEngine.ts` *(solo `nowHoraLabel` → `HH:mm:ss` `America/Bogota` y soporte opcional `hora` por entrada)*
4. `[MODIFICAR]` `app/api/costeo-diario/route.ts` *(solo `itemReg.hora` → `HH:mm:ss` `America/Bogota` leyendo sello `[VOZ HH:mm:ss]` o `created_at`)*
5. `[NUEVO]` `tests/costeo-voice-engine.test.ts`

#### Cambios Precisos por Archivo (`WP-COSTEO-VOZ-01`)

1. **`lib/costeoVoiceEngine.ts` (Motor Puro 100% Determinístico, `0` React/Next):**
   - **Taxonomía cerrada de 8 Intents (`CosteoVoiceIntentType`):**
     - `ADD_ITEMS`: Extrae `1..N` ítems en una sola frase (ej. *"punta de anca diez porciones y tomate chonto cuatro kilos y medio"*).
     - `SWITCH_TAB`: Cambia entre las 7 pestañas canónicas (`COCINA_APERTURA`, `TRASLADOS`, `DEVOLUCIONES`, `COCINA_CIERRE`, `CONSUMOS`, `MERMAS`, `BODEGA`).
     - `WHERE_AM_I`: Responde con pestaña actual, fecha de la hoja y cantidad/total acumulado en la pestaña activa.
     - `READ_LAST`: Lee el último o los últimos `N` (`count: 1..10`) ingresos registrados en la sesión/pestaña con cantidad, unidad, subtotal y hora.
     - `UNDO_LAST`: Deshace el último ingreso (o lote de `N`) identificando los `registroIds` reales para `DELETE_ITEM`.
     - `CORRECT_ITEM`: Corrige cantidad y/o unidad de un insumo recién ingresado en la pestaña activa (ej. *"corrige la punta de anca a doce porciones"* → resuelve `UPDATE` sobre el último registro coincidente o reemplazo limpio).
     - `PAUSE`: Cierra turno activo / pausa escucha manos libres (*"pausa"*, *"terminé"*, *"silencio"*, *"descansa"*).
     - `IGNORE_CHATTER`: Descarta conversación casual, saludos a terceros, gritos de cocina o ruido sin intención de inventario (*"pásame el cuchillo"*, *"ya voy"*, *"qué calor hace"*) devolviendo `shouldSave: false` y `ttsMessage: null` (silencio operativo sin ensuciar la hoja).
   - **Fast-Path Local `0-Tokens` (`tryResolveLocalFastVoiceCommand`):**
     - Resuelve en `<1ms` en cliente/servidor sin gastar cuota Free Tier de Gemini:
       - Palabra gatillo `"oye eliana"` / `"hola eliana"` (recorta el prefijo y evalúa si viene comando pegado o solo apertura de sesión).
       - Comandos puros de control: `SWITCH_TAB` (*"pásate a mermas"*, *"ir a cierre"*), `WHERE_AM_I` (*"dónde estoy"*, *"en qué pestaña estoy"*), `READ_LAST` (*"lee el último"*, *"léeme los últimos tres"*), `UNDO_LAST` (*"borra el último"*, *"deshacer"*), `PAUSE` (*"pausa"*, *"terminé"*).
       - Filtro temprano de ruido/muletillas evidentes (`< 2` letras útiles, interjecciones sueltas) → `IGNORE_CHATTER`.
   - **Resolución Estricta de Catálogo, Unidades y Precios Oficiales (`resolveVoiceItemsAgainstCatalog`):**
     - **Prohibición absoluta de precios generados por IA:** El schema de Gemini **ni siquiera incluye campo de precio**. El motor cruza cada `rawName` contra `catalogo_insumos` (y `productos_venta` solo si `activeTab === 'CONSUMOS'`) usando normalización NFD, diccionario de sinónimos gastronómicos de La Finca y similitud difusa (`score >= 0.62`).
     - Si un insumo no alcanza umbral confiable en catálogo oficial, lo marca `unresolved: true` y **no lo guarda**, informando por TTS qué nombre no reconoció.
     - **Conversión oficial de unidades:** Reutiliza `getPosEquivalenceOptions` / `resolveOfficialBaseUnit` (`lib/posInsumosHelper.ts`): convierte `porciones` (`peso_estandar_porcion_kg`), `libras` (`0.5 Kg`), `gramos` (`0.001 Kg`), `panales` (`30 Und`), `arrobas` (`12.5 Kg`), `bultos` (`50 Kg`), `cajas x12/x24` a `baseQty` y `baseUnit`.
     - **Precio oficial:** Toma `preciosVigentes[item.id]?.unitPrice` (si `> 0`) o `Number(item.costo_unitario_kg || item.costo_unitario_base || 0)` desde `catalogo_insumos`; calcula `subtotal = Math.round(baseQty * officialUnitPrice)`.
     - **Hora exacta:** Sella `horaExacta = formatBogotaExactTime()` (`HH:mm:ss`) y construye `observaciones` con equivalencia + `Resp:`/`Motivo:` + `[VOZ HH:mm:ss]`.
   - **Generador de Respuesta TTS Concisa (`buildVoiceTtsConfirmation`):**
     - Textos breves en español colombiano (`<= 14` palabras por turno) para lectura rápida a `1.08x` (ej. *"Registrado: Punta de anca, 3.5 kilos, ciento treinta y tres mil pesos."*).

2. **`app/api/costeo-diario/voz/route.ts` (Endpoint Gemini Free-Tier Safe):**
   - Usa `@google/generative-ai` (`^0.24.1` ya instalado en `package.json:33`) con `process.env.GEMINI_API_KEY` (verificado en `.env.local`).
   - Modelo canónico: `gemini-2.5-flash-lite` con `generationConfig: { temperature: 0.1, maxOutputTokens: 450, responseMimeType: 'application/json' }`.
   - **Optimización de Tokens (Free Tier `15 RPM`):**
     - No envía precios ni UUIDs largos al LLM; inyecta únicamente un índice compacto de nombres/categorías activos cacheado en memoria (`60s` TTL) + `activeTab` + los últimos `5` ítems recientes de la sesión para resolver referencias como *"corrige el anterior"*.
     - Prompt del sistema blindado contra `IGNORE_CHATTER` (charla de cocina, bromas, órdenes de platos a meseros, frases truncadas sin cantidad → `intent: "IGNORE_CHATTER"`).
     - Valida y sanea la salida JSON de Gemini pasándola siempre por `resolveVoiceCommandResult(...)` de `lib/costeoVoiceEngine.ts` junto con `catalogo_insumos` oficial en servidor, devolviendo al cliente los ítems ya valorizados con precio oficial y hora `HH:mm:ss` (`America/Bogota`).
     - Manejo limpio de errores `429` (cuota Free Tier) o falta de red con código tipificado `VOICE_RATE_LIMIT` y mensaje TTS claro (*"Límite de voz temporal, espera unos segundos"*).

3. **`lib/costeoOptimisticEngine.ts` y `app/api/costeo-diario/route.ts`:**
   - Actualizar `nowHoraLabel()` en `lib/costeoOptimisticEngine.ts:39` para usar `formatBogotaExactTime()` (`HH:mm:ss` en `America/Bogota`) y respetar `entry.horaExacta` si viene pre-sellada.
   - Actualizar `app/api/costeo-diario/route.ts:682` para extraer `[VOZ HH:mm:ss]` / `[HH:mm:ss]` de `reg.observaciones` o formatear `reg.created_at` con `formatBogotaExactTime(reg.created_at)`.

---

### Paquete 2 — `WP-COSTEO-VOZ-02`: UI Reutilizable de Voz, Modos Espacio / Manos Libres, VAD, Audio y TTS Anti-Eco

#### Objetivo
Integrar un único asistente visual y acústico reutilizable en **Hoja Normal** (`app/costeo-diario/page.tsx`) y **Conteo Rápido** (`app/costeo-diario/pos/page.tsx`) operable en PC, web y celular (con o sin audífonos), coexistiendo sin regresiones con `lib/costeoPosKeyboardEngine.ts`.

#### Lista Cerrada de Archivos del Paquete 2
1. `[NUEVO]` `lib/costeoVoiceAudioController.ts` *(Web Audio API 3 beeps sintéticos + TTS nativo `$0` con mutex anti-eco + Web Speech API / VAD timer)*
2. `[NUEVO]` `components/costeo-diario/CosteoVoiceAssistantBar.tsx` *(Componente UI reutilizable Light/Dark Editorial 1px + tarjeta flotante de último ingreso en vivo)*
3. `[MODIFICAR]` `lib/costeoPosKeyboardEngine.ts` *(helper puro `shouldInterceptSpaceForVoice` para arbitraje limpio de Barra Espaciadora sin romper `GRID` / inputs)*
4. `[MODIFICAR]` `app/costeo-diario/pos/page.tsx` *(montaje del asistente en cabecera + conexión a `BATCH_INSERT_POS` / `DELETE_ITEM` / `UPDATE` optimista + hora `HH:mm:ss` en `F5`)*
5. `[MODIFICAR]` `app/costeo-diario/page.tsx` *(montaje del asistente en subheader de hoja activa + conexión optimista a `sheets` y pestañas + hora `HH:mm:ss` en historial)*
6. `[NUEVO]` `e2e/10-costeo-asistente-voz.spec.ts` *(prueba E2E determinística con mock de SpeechRecognition + `/api/costeo-diario/voz`)*

#### Cambios Precisos por Archivo (`WP-COSTEO-VOZ-02`)

1. **Modos de Activación y Coexistencia Estricta con Teclado (`lib/costeoPosKeyboardEngine.ts` + `CosteoVoiceAssistantBar.tsx`):**
   - **Selector compacto en UI:**
     - `OFF` (Modo Voz apagado — comportamiento 100% clásico).
     - `ESPACIO · SOSTENIDA` (Push-to-Talk).
     - `ESPACIO · AL TOQUE` (Toggle + corte por silencio `2.2s`).
     - `MANOS LIBRES ("Oye Eliana")` (100% sin botones).
   - **Regla pura `shouldInterceptSpaceForVoice(params)` (`lib/costeoPosKeyboardEngine.ts`):**
     - Devuelve `false` inmediatamente si:
       1. `voiceMode === 'OFF'` o `voiceMode === 'HANDS_FREE'`.
       2. El foco está en cualquier `INPUT`, `TEXTAREA`, `SELECT` o `[contenteditable="true"]` (permite escribir espacios normales en buscador, responsable de consumo, notas o modales).
       3. Hay un modal administrativo abierto en Hoja Normal (`Nueva Hoja`, `Limpiar Hoja`, `Exportar PDF`, `Importar TXT`).
     - Con `voiceMode === 'PTT_HOLD'` (*Sostenida*):
       - `keydown` (`e.code === 'Space'`): ignora `if (e.repeat) { e.preventDefault(); return; }`; en el primer pulso ejecuta `e.preventDefault(); e.stopImmediatePropagation();` (registrado en `window` capture antes o coordinado vía prop `voiceSpaceInterceptActive` en `pos/page.tsx`), emite `beepListenStart()` y abre captura de micrófono.
       - `keyup` (`e.code === 'Space'`): cierra captura y envía el texto acumulado en ese turno.
     - Con `voiceMode === 'PTT_TAP'` (*Al toque*):
       - Primer `keydown` (`!e.repeat`): inicia escucha + arma temporizador VAD de silencio (`2200ms` tras último `onresult` parcial/final).
       - Segundo `keydown` (`!e.repeat`) o silencio `>= 2.2s`: corta escucha y procesa el turno.
     - **Invariante de no-regresión:** Con `voiceMode === 'OFF'` (por defecto al cargar) o en `HANDS_FREE`, `Espacio` en `/costeo-diario/pos` conserva intacto `ESPACIO CONTAR` sobre `GRID`, `TOP_BAR`, `PARALLEL_LIST` y `CALC_*`, y `Enter` sigue abriendo la calculadora incluso cuando `voiceMode` está en `PTT_*`.

2. **Modo 100% Manos Libres (`"Oye Eliana"`) con Sesiones por Turnos y Auto-Pausa (`lib/costeoVoiceAudioController.ts`):**
   - **Estado 1 — `STANDBY_WAKE_WORD` (Escucha pasiva local `$0`):**
     - `SpeechRecognition` (`lang = 'es-CO'`, `continuous = true`, `interimResults = true`) analiza localmente en el navegador sin llamar a `/api/costeo-diario/voz`.
     - Solo cuando detecta la frase gatillo normalizada (`"oye eliana"`, `"hola eliana"`, `"hey eliana"`):
       - Emite `beepListenStart()`.
       - Si el usuario dijo comando en la misma frase (*"Oye Eliana pasa a mermas y anota dos kilos de tomate"*), recorta el gatillo y procesa el comando de inmediato, dejando abierta la sesión activa.
       - Si solo dijo *"Oye Eliana"*, responde por TTS *"Te escucho en [Pestaña]"* y abre `ACTIVE_TURN_SESSION`.
   - **Estado 2 — `ACTIVE_TURN_SESSION` (Dictado continuo por turnos con VAD `2.0s–2.5s`):**
     - Cada vez que el usuario habla, acumula resultados parciales (`interimResults`) en pantalla en vivo y reinicia un timer de silencio VAD de `2250ms`.
     - Al callarse `2.25s`, cierra el turno, envía la frase (primero por `tryResolveLocalFastVoiceCommand`, y si requiere NLU a `POST /api/costeo-diario/voz`), ejecuta la acción optimista, suena beep, habla confirmación TTS y **reabre automáticamente el siguiente turno** al terminar el TTS.
     - Reinicia el watchdog de inactividad de **`45s`** en cada turno válido (ignorando `IGNORE_CHATTER` para que el ruido de fondo no mantenga abierta la sesión indefinidamente).
   - **Transición a Auto-Pausa (`STANDBY_WAKE_WORD`):**
     - Al detectar intent `PAUSE` (*"Pausa"*, *"Terminé"*, *"Gracias Eliana"*) o al cumplirse **`45s` sin dictado válido**: emite beep suave de pausa, anuncia *"Sesión en pausa. Di Oye Eliana para continuar"* y regresa a escucha local de palabra gatillo (`0` llamadas a API).

3. **Feedback Acústico (`AudioContext`), TTS `$0` Anti-Eco y Visualización en Vivo:**
   - **3 Beeps Sintéticos (`AudioContext` puro, 0 archivos `.mp3`, funciona offline y en celular tras primer gesto):**
     1. *Escucha activa:* doble tono ascendente corto (`520Hz → 780Hz`, `90ms`, ganancia suave `0.08`).
     2. *Guardado exitoso:* acorde limpio (`660Hz → 990Hz`, `110ms`).
     3. *Error / No reconocido:* tono grave doble (`280Hz → 210Hz`, `160ms`).
   - **Blindaje Anti-Eco sin Audífonos (PC / Altavoz de Celular):**
     - Antes de llamar `window.speechSynthesis.speak(utterance)` (`lang: 'es-CO'`, fallback `'es-MX'`/`'es-ES'`), el controlador activa `isSpeakingMutex = true` y ejecuta `recognition.abort()` / pausa captura del micrófono.
     - Al dispararse `utterance.onend` / `utterance.onerror` (más guardián de seguridad `timeout` por si Safari/Android WebView omite `onend`), espera **`220ms`** de cola acústica (reverberación de cocina) antes de liberar `isSpeakingMutex = false` y reanudar `recognition.start()`. Así **jamás** se transcribe su propia voz.
   - **Tarjeta / Barra en Vivo (`CosteoVoiceAssistantBar.tsx`):**
     - Compatible con `LIGHT`/`DARK`, bordes editoriales `1px`, táctil en móvil (botón grande *Mantener / Tocar para hablar* cuando no hay teclado físico) y compacta en desktop.
     - Muestra: estado del micrófono (`Inactivo` / `Esperando "Oye Eliana"` / `Escuchando...` / `Procesando...` / `Hablando...`), transcripción parcial en vivo y **Feed en vivo del último ingreso** con: **Insumo**, **Cantidad + Unidad** (y equivalencia en porciones si aplica), **Precio Oficial (`$ COP/u`)**, **Subtotal (`$ COP`)**, **Pestaña** y **Hora Exacta (`HH:mm:ss`)** + botón `Deshacer` a 1 clic.

---

## 4. Garantías de No-Regresión

1. **Zona Congelada 100% Intacta:** `git diff` sobre POS de ventas, comanderos, Tauri Rust, impresoras, `middleware.ts` y migraciones SQL será exactamente **`0` líneas**.
2. **Precios e Integridad Contable:** Ningún costo unitario ni subtotal proviene del LLM; toda inserción por voz reutiliza el mismo contrato `BATCH_INSERT_POS` y `DELETE_ITEM` de `POST /api/costeo-diario`, disparando `rpc_sync_costeo_diario` para mantener cuadrados `costo_apertura`, `costo_bruto`, `devoluciones`, `costo_cierre`, `costo_consumos`, `costo_mermas`, `consumo_real` y `food_cost_porcentaje`.
3. **Teclado Espacial de Conteo Rápido (`e2e/08-costeo-pos-teclado-y-paralelo.spec.ts`):** Con Modo Voz en `OFF` (estado inicial por defecto), las teclas `↑↓←→`, `Auto-búsqueda A-Z`, `Espacio` (*Contar*), `Supr`, `F4` (*Paralelo*), `F5` (*Contados hoy*) y `Esc` operan exactamente igual que hoy.
4. **Layout y Scroll:** `CosteoVoiceAssistantBar` se integra en la cabecera `shrink-0` existente (`<= 40px` alto) sin introducir `overflow-hidden` adicionales ni romper `flex-1 min-h-0 overflow-y-auto` en `/costeo-diario` ni `/costeo-diario/pos`.
5. **Degradación Elegante de Navegador:** En navegadores sin `SpeechRecognition` / `webkitSpeechRecognition` (ej. Firefox Desktop sin flag), el componente oculta Manos Libres y habilita entrada rápida asistida / aviso claro sin romper el render ni lanzar excepciones.

---

## 5. Gates de Verificación por Paquete

### Gates `WP-COSTEO-VOZ-01` (Motor + API)
1. `npx vitest run tests/costeo-voice-engine.test.ts tests/costeo-pos-keyboard.test.ts` → **100% PASS** cubriendo:
   - Los 8 intents (`ADD_ITEMS` simple y múltiple, `SWITCH_TAB` en las 7 pestañas, `WHERE_AM_I`, `READ_LAST` `1` y `N`, `UNDO_LAST`, `CORRECT_ITEM`, `PAUSE`, `IGNORE_CHATTER` ante charla casual).
   - Matching con precios oficiales de `catalogo_insumos` (ignorando/rechazando cualquier precio externo), conversión de porciones a `Kg` y formato `formatBogotaExactTime` → `HH:mm:ss` exacto en `America/Bogota`.
2. `npm run typecheck` → **0 errores TypeScript (`strict: true`)**, verificando `0` imports de React/Next en `lib/costeoVoiceEngine.ts`.
3. Prueba de contrato `POST /api/costeo-diario/voz` (con mock de `@google/generative-ai` y validación de `responseMimeType: 'application/json'` sobre `gemini-2.5-flash-lite` + manejo de `429` y `IGNORE_CHATTER`).

### Gates `WP-COSTEO-VOZ-02` (UI Dual + Audio/TTS + E2E)
1. `npm run typecheck` y `npx vitest run tests/costeo-pos-keyboard.test.ts tests/costeo-voice-engine.test.ts` → **100% PASS** (incluyendo `shouldInterceptSpaceForVoice` en `OFF`, `PTT_HOLD` con `e.repeat`, `PTT_TAP`, `HANDS_FREE` y foco en `<input>`).
2. `npx playwright test e2e/08-costeo-pos-teclado-y-paralelo.spec.ts e2e/10-costeo-asistente-voz.spec.ts` → **100% PASS** validando:
   - No-regresión total del flujo de teclado actual en `/costeo-diario/pos`.
   - Dictado por voz en Hoja Normal y Conteo Rápido, cambio entre las 7 pestañas, descarte de `IGNORE_CHATTER`, bloqueo anti-eco del micrófono durante TTS y visualización en vivo de insumo, cantidad, precio oficial, subtotal y hora `HH:mm:ss`.
3. Auditoría de frontera: `git status --short` confirmando únicamente los archivos de la lista cerrada y **0 archivos tocados en Zona Congelada**.

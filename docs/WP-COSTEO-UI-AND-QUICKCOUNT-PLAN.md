# Plan Quirúrgico de Auditoría y Ejecución — `WP-COSTEO-UI-AND-QUICKCOUNT-01`

- **Estado:** Auditoría completada en modo **SOLO LECTURA** (`0` archivos de código fuente editados).
- **Alcance:** Limpieza visual y ocultación de categorías vacías en Hoja de Costeo Diario (`/costeo-diario`), aislamiento del panel Paralelo F4 + columnas no comprimibles en Tablero F5 (`CONTADOS HOY`), y edición rápida inline del gramaje por porción (`[Editar g]`) con persistencia en BD y recálculo instantáneo en Conteo Rápido (`/costeo-diario/pos`).
- **Esquema SQL / Migraciones:** **`0-SQL`** (usa exclusivamente columnas existentes en `public.catalogo_insumos`).

---

## 0. Zona Congelada (Invariantes Intocables)

Queda **estrictamente prohibido** modificar cualquiera de los siguientes archivos o rutas durante la ejecución de `WP-COSTEO-UI-AND-QUICKCOUNT-01`:

- `components/pos/PosAppShell.tsx`
- `components/comandero/*`
- `app/api/pos/*`
- `lib/posLanRouting.ts`
- `lib/posHardwareBridge.ts`
- `src-tauri/*`
- `middleware.ts`
- `supabase/migrations/*` (**`0-SQL`**)

---

## 1. Auditoría y Mapeo Exacto por Requerimiento (`archivo + línea`)

### Requerimiento 1 — Limpieza visual en `app/costeo-diario/page.tsx`

#### 1.1. Hallazgos (`archivo + línea`)
En la vista activa de Hoja de Costeo (`app/costeo-diario/page.tsx:3612-5063`) se apilan hasta **5 niveles consecutivos de cajas con bordes `border-zinc-300`** en menos de `220px` verticales:

1. **Contenedor raíz y scroll vertical (`app/costeo-diario/page.tsx:3612` y `L3813`):**
   - `L3612`: `<div className="flex flex-col h-[calc(100dvh-53px)] md:h-[calc(100vh-57px)] ... bg-white overflow-hidden">`
   - `L3813`: `<div className="flex-1 overflow-y-auto min-h-0 bg-white">` (**invariante de scroll que debe conservarse intacto**).
2. **Cabecera fija superior + subheader (`app/costeo-diario/page.tsx:3618-3808`):**
   - `L3618`: `border-b border-zinc-300` + `L3621`: `border-b border-zinc-200` + pestañas con `border-t-2 border-r border-l border-zinc-200` (`L3625-3672`) + botones/badges del subheader cada uno con `border border-zinc-300` (`L3693`, `L3705`, `L3739`, `L3752`).
3. **Tira segmentada de vistas operativas (`app/costeo-diario/page.tsx:3970-4022`):**
   - `L3971`: `<div className="inline-flex ... border border-zinc-300 bg-white rounded-none divide-x divide-zinc-300">`.
   - **Restricción E2E detectada (`e2e/08-costeo-pos-teclado-y-paralelo.spec.ts:281-287`):** Playwright valida sobre `data-testid="costeo-sheet-tab-BODEGA"` que `backgroundColor === 'rgb(255, 255, 255)'` y `borderRadius === '0px'`.
4. **Caja redundante de título operativo y switches (`app/costeo-diario/page.tsx:4074-4141`):**
   - `L4074`: `<div className="bg-white border border-zinc-300 rounded-none p-3 px-4 ...">` encerrando el subtítulo de la vista activa y otro badge bordeado `"Operación Activa"` (`border border-zinc-300` en `L4085`), inmediatamente debajo de los tabs (`L3971`) y encima del formulario `+ Añadir insumo` (`L4177`) y las cajas de categorías (`L4519`).
5. **Formulario desplegable `+ Añadir insumo` (`app/costeo-diario/page.tsx:4177-4461`):**
   - `L4177`: `<div className="bg-white border border-zinc-300 rounded-none p-3.5 sm:p-4 ...">` con `border-b border-zinc-200` interno (`L4179`) y barra de previsualización bordeada (`L4409`).
6. **Tarjetas de cada categoría (`app/costeo-diario/page.tsx:4517-4782`):**
   - `L4519`: Cada categoría monta una jaula `border border-zinc-300`, más `border-b border-zinc-200` en su encabezado (`L4525`), más `border-b border-slate-100` en columnas (`L4549`) y `divide-y divide-slate-100` en filas (`L4559`).
7. **Panel derecho `LIQUIDACIÓN COCINA DEL DÍA` / `LIQUIDACIÓN BODEGA DEL DÍA` (`app/costeo-diario/page.tsx:4787-5060`):**
   - `L4788`: `border border-zinc-300 p-4`, `L4790`: `border-b border-zinc-200`, `L5002`: franja `-mx-4 px-4 border-t border-b border-zinc-300` en *Costo Consumo Real*, `L5018`: `border-t border-zinc-200`, y **doble línea consecutiva** en Bodega (`L5033` `border-t border-zinc-300 pt-3` seguida en `L5034` por `border-b border-zinc-200 pb-2 mb-2`).
8. **Listado inicial de hojas (`app/costeo-diario/page.tsx:3900-3953`):**
   - `L3900`: Rejilla pesada `border-t border-l border-zinc-300` con `border-r border-b border-zinc-300` por fila (`L3909`) e ícono/badges internos con bordes adicionales (`L3912`, `L3921`, `L3926`).

#### 1.2. Diseño del Cambio Quirúrgico
- **Preservación de Light/Dark, Scroll y E2E:**
  - Mantener intactos `L3612` y `L3813` (`flex-1 overflow-y-auto min-h-0`) y usar divisores neutros compatibles con Light/Dark (`border-zinc-200/80 dark:border-zinc-800`, `divide-zinc-100 dark:divide-zinc-800/70`), manteniendo `bg-white` (`#FFFFFF`) y `rounded-none` (`0px`) en `costeo-sheet-tab-*` (`L3971-4021`, solo suavizando el borde/divisor de `zinc-300` a `zinc-200/80`).
- **Desencajonamiento y respiración espacial en la hoja activa (`L3961-5060`):**
  1. Aumentar ritmo vertical de la columna principal (`L3965`) de `space-y-3.5` a `space-y-5`.
  2. **Barra de vista operativa (`L4074-4141`):** Eliminar la caja envolvente `border border-zinc-300` y el badge redundante `"Operación Activa"` (`L4085-4087`); dejar una fila limpia sin bordes laterales (`py-1 flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-zinc-100 dark:border-zinc-800/60`) que alinee el título de sección a la izquierda y los switches minimalistas (`Incluir Cocina Apertura` / `Incluir Devoluciones`) a la derecha.
  3. **Formulario `+ Añadir insumo` (`L4177`):** Suavizar `border-zinc-300` a `border-zinc-200/80 dark:border-zinc-800 bg-zinc-50/30 dark:bg-zinc-900/30 p-4`.
  4. **Bloques de categoría (`L4517-4560`):** Retirar el marco cerrado de 4 lados `border border-zinc-300` por categoría; usar secciones abiertas separadas por `space-y-5` con un único encabezado limpio con línea inferior sutil (`border-b border-zinc-200/80 dark:border-zinc-800 pb-2 px-1`), cabecera de columnas discreta (`border-b border-zinc-100 dark:border-zinc-800/60`) y filas separadas solo por `divide-y divide-zinc-100 dark:divide-zinc-800/60`.
  5. **Liquidación lateral (`L4788-5060`):** Suavizar el contenedor a `border border-zinc-200/80 dark:border-zinc-800 p-5 space-y-5`, reemplazar las líneas dobles `-mx-4 border-t border-b border-zinc-300` de *Costo Consumo Real* (`L5002`) por un bloque limpio `bg-zinc-50/80 dark:bg-zinc-900/50 px-3 py-2.5 border-t border-zinc-200/70 dark:border-zinc-800`, y eliminar la línea inferior duplicada del título de Bodega (`L5034`).
  6. **Listado de hojas (`L3900-3953`) y cabecera (`L3618, L3693-3752`):** Reemplazar la cuadrícula `border-zinc-300` por una lista limpia `divide-y divide-zinc-200/70 border-y border-zinc-200/70` y suavizar `border-zinc-300` → `border-zinc-200` en subheader.

---

### Requerimiento 2 — Ocultar categorías vacías en `app/costeo-diario/page.tsx`

#### 2.1. Hallazgos (`archivo + línea`)
1. **Origen de las categorías con `0` registros:** `GET /api/costeo-diario` (`app/api/costeo-diario/route.ts:624-634` y `L765-775`) devuelve siempre las 8 `standardCategories` en `sheet.categories` aunque `items` venga vacío (`[]`).
2. **Barra `"Categorías de Insumos"` (`app/costeo-diario/page.tsx:4465-4485`):**
   - Renderiza siempre `Categorías de Insumos ({activeSheet.categories.length})` + `Expandir todas | Colapsar todas`, mostrando `(8)` incluso cuando la hoja o la sección activa tiene **0 conteos**.
3. **Renderizado actual de tarjetas vacías (`app/costeo-diario/page.tsx:4488-4545` y `L4773-4777`):**
   - En `CONSUMOS` (`L4489-4501`) inyecta 2 categorías fijas aunque estén en `0`; en las demás vistas (`L4502`) recorre las 6 categorías estándar.
   - Calcula `displayItems` (`L4508-4515`) filtrando por `getItemMetricsForView(it)`, **pero no descarta la categoría cuando `displayItems.length === 0`**, pintando 6 cajas vacías con badge `0`, `Subtotal: $0` y el texto `"Sin registros activos para esta categoría en la vista seleccionada."` (`L4773-4777`).

#### 2.2. Diseño del Cambio Quirúrgico
1. **Pre-cálculo derivado `visibleCategoriesForView` (`app/costeo-diario/page.tsx`, antes del `return` o en bloque derivado de `activeSheet`):**
   - Tomar la lista base de categorías según `activeOperationalView` (`CONSUMOS` vs resto de vistas operativas, conservando la lógica exacta de `L4488-4503`).
   - Para cada categoría, calcular:
     - `displayItems`: exactamente con la regla actual de `getItemMetricsForView(it)` (`L4508-4515`, respetando `incluirCocinaApertura` e `incluirDevoluciones` en `TRASLADOS`).
     - `catViewTotal`: suma de `getItemMetricsForView(it).total` sobre `displayItems` (equivalente exacto a `calculateCategoryViewTotal(cat)`).
   - **Filtrar estrictamente a `displayItems.length >= 1`.**
2. **Renderizado limpio en `L4464-4782`:**
   - **Cuando `visibleCategoriesForView.length === 0` (0 conteos en la vista activa):** No renderizar la barra `"Categorías de Insumos (...)" / "Expandir todas | Colapsar todas"` ni ninguna tarjeta vacía, dejando el espacio debajo de `+ Añadir insumo` completamente limpio.
   - **Cuando `visibleCategoriesForView.length >= 1`:** Mostrar la barra sutil `Categorías de Insumos (${visibleCategoriesForView.length})` (con `Expandir todas | Colapsar todas` operando únicamente sobre las categorías visibles) y renderizar **solo** los grupos con `>= 1` insumo ingresado, cada uno con su conteo `displayItems.length` y `Subtotal: $${catViewTotal.toLocaleString('es-CO')}`.
   - Eliminar el bloque muerto de estado vacío por categoría (`L4773-4777`).

---

### Requerimiento 3 — Vista F5 (`CONTADOS HOY`) en `app/costeo-diario/pos/page.tsx`

#### 3.1. Hallazgos (`archivo + línea`)
1. **Estados involucrados (`app/costeo-diario/pos/page.tsx:142` y `L148`):**
   - `L142`: `const [showParallelPanel, setShowParallelPanel] = useState(true);`
   - `L148`: `const [onlyCounted, setOnlyCounted] = useState<boolean>(false);`
2. **Atajo global `F5` (`app/costeo-diario/pos/page.tsx:784-791`) y botón `✓ Contados hoy F5` (`L1598-1615`):**
   - Ambos hacen `setOnlyCounted((v) => !v)` **sin** cerrar `showParallelPanel`, dejando el panel izquierdo abierto (`300px`/`330px`) encima/al lado del tablero F5.
3. **Atajo global `F4` (`app/costeo-diario/pos/page.tsx:794-799`) y dependencias del `useEffect` (`L1097-1123`):**
   - `L794-799` ejecuta `setShowParallelPanel((v) => !v)` aún cuando `onlyCounted === true`.
   - **Detalle crítico de closure:** `onlyCounted` **no está incluido** actualmente en el array de dependencias del `useEffect` de teclado (`L1097-1123`).
4. **Render del panel Paralelo (`app/costeo-diario/pos/page.tsx:1397`) y del botón `PARALELO F4` (`L1579-1596`):**
   - `L1397`: `{showParallelPanel && (<aside data-testid="costeo-parallel-panel" ...>` se monta incluso con `onlyCounted === true`.
   - `L1579-1596`: `<button data-testid="costeo-toggle-parallel" ...>Paralelo F4</button>` permanece visible mientras F5 está activo.
5. **Compresión de las 7 columnas de F5 (`app/costeo-diario/pos/page.tsx:1693-1790` + `lib/costeoPosKeyboardEngine.ts:311-324`):**
   - `f5Board.columns` define 7 columnas fijas (`TRASLADOS`, `COCINA_APERTURA`, `COCINA_CIERRE`, `BODEGA`, `DEVOLUCIONES`, `CONSUMOS`, `MERMAS`).
   - En `L1693-1694`, el layout usa `<div className="flex-1 overflow-auto ..."><div className="grid grid-cols-1 md:grid-flow-col md:auto-cols-[minmax(230px,1fr)] min-h-full">`, lo que apila verticalmente en `<md` y carece de `min-w` fijo con `shrink-0` en un track flex horizontal explícito.

#### 3.2. Diseño del Cambio Quirúrgico
1. **Transición unificada `handleToggleCountedF5` (`app/costeo-diario/pos/page.tsx`):**
   - Reutilizar una única función `toggleCountedMode` tanto en `onKeyDown` (`e.key === 'F5'`, `L784-791`) como en `onClick` de `data-testid="costeo-toggle-counted"` (`L1598-1604`):
     - Si entra a F5 (`nextOnlyCounted === true`): `setOnlyCounted(true)`, **`setShowParallelPanel(false)`**, `setFocusZone('GRID')`, `setGridIdx(0)`.
     - Si sale de F5 (`nextOnlyCounted === false`): `setOnlyCounted(false)`, `setFocusZone('GRID')`, `setGridIdx(0)`.
2. **Bloqueo total de `PARALELO F4` durante F5:**
   - **Teclado (`L794-799`):** Si `e.key === 'F4'`, hacer `e.preventDefault(); e.stopPropagation(); if (onlyCounted) return; setShowParallelPanel((v) => !v);` e **incluir `onlyCounted` en las dependencias del `useEffect` (`L1097-1123`)**.
   - **Botón (`L1579-1596`):** Envolver `<button data-testid="costeo-toggle-parallel" ...>` en `{!onlyCounted && ( ... )}` para ocultarlo mientras F5 esté activo.
   - **Panel lateral (`L1397`):** Blindar la condición de montaje a `{!onlyCounted && showParallelPanel && ( ... )}`.
3. **7 columnas con ancho mínimo fijo no comprimible y scroll horizontal (`L1693-1790`):**
   - Contenedor externo (`L1693`): `<div data-testid="costeo-f5-columns-scroll" className={`flex-1 min-h-0 w-full overflow-x-auto overflow-y-hidden border-t border-l ${borderCol}`}>`.
   - Pista horizontal (`L1694`): `<div className="flex flex-row items-stretch min-w-max h-full">`.
   - Cada una de las 7 columnas (`L1713-1718`, `data-testid={`f5-col-${col.key}`}`): `min-w-[260px] w-[260px] shrink-0 flex flex-col h-full border-r border-b`, manteniendo `flex-1 min-h-0 overflow-y-auto` en su lista interna de movimientos (`L1735`) para scroll vertical independiente por columna.

---

### Requerimiento 4 — Edición rápida del peso de porción por defecto (`[Editar g]`, ej. `333g`) en `app/costeo-diario/pos/page.tsx`

#### 4.1. Auditoría Forense de `[Editar $]` y Esquema `catalogo_insumos` (`archivo + línea`)
1. **Cómo funciona hoy `[Editar $]` en la UI (`app/costeo-diario/pos/page.tsx`):**
   - **Estado (`L154-155`):** `customUnitPrice` (`string`) y `editingPrice` (`boolean`).
   - **Hidratación (`L347-389`):** `getEffectivePriceInfo(item)` prioriza `activeSheet?.preciosVigentes?.[item.id]?.unitPrice` y cae a `Number(item.costo_unitario_kg || 0)`.
   - **Control inline (`L1929-1961`):** El botón `${price}/{baseUnit} [Editar $]` activa `editingPrice = true`, montando `<input type="number" value={customUnitPrice} ... />` + botón `OK` (`Enter` confirma, `Escape` cancela en `L801-808`).
   - **Persistencia actual de `[Editar $]`:** Al pulsar `OK`/`Enter`, `[Editar $]` solo actualiza `customUnitPrice` en memoria local de la calculadora (recalculando `calculatedPreview` en `L433-443` y enviándose como `costo_unitario` del movimiento a `registros_costeo_cocina` en `POST /api/costeo-diario` `BATCH_INSERT_POS`, `L613-638`), **sin** actualizar la fila maestra en `catalogo_insumos`.
2. **Endpoint de catálogo y columnas reales en `public.catalogo_insumos`:**
   - **Endpoint maestro existente (`app/api/catalogo/route.ts:238-340` — `PUT /api/catalogo`):**
     - Columnas de precio en `catalogo_insumos`: `costo_unitario_kg` y `costo_unitario_base` (`L305-308`), sincronizadas bidireccionalmente por el trigger PostgreSQL `trg_sync_catalogo_insumos_fields` (`supabase/migrations/20261206180000_refactor_unificado_categorias_kardex_costeo_y_crm_pos.sql:281-308`).
     - **Columna exacta del peso por porción en `catalogo_insumos`:** **`peso_estandar_porcion_kg`** (almacenada en **Kilogramos**, ej. `0.333` para `333g`, `0.35` para `350g`; leída en `lib/posInsumosHelper.ts:15, 185-198, 243-252` y actualizada en `app/api/catalogo/route.ts:302-304`). No existe columna `peso_porc_gramos` en PostgreSQL.
     - Invalidación de caché: `PUT /api/catalogo` invoca `bumpPosCatalogVersion(supabase)` (`app/api/catalogo/route.ts:332` → `lib/posCatalogCache.ts`), que limpia `getInsumosCatalogCache()`.
3. **Hallazgo Crítico RBAC + Zona Congelada (`middleware.ts:224-239` y `app/api/costeo-diario/route.ts:336-349`):**
   - `middleware.ts` (**Zona Congelada — prohibido tocar**) define en `L225`: `isCatalogRead = pathname.startsWith('/api/catalogo') && req.method === 'GET'`. Para usuarios con rol **`BODEGA`** (`acceso_costeo` / `acceso_ingreso_rapido`, pero `acceso_admin_total = false`), **`PUT /api/catalogo` devuelve `403 FORBIDDEN_ROLE`**, mientras que **`POST /api/costeo-diario` SÍ está permitido** (`L224, L232`).
   - Adicionalmente, `app/api/costeo-diario/route.ts:336-349` mantiene un caché en memoria propio `cachedCatalog` cuyo `SELECT` (`L344`) omitía `peso_estandar_porcion_kg`.

#### 4.2. Diseño de `[Editar g]` Inline + Persistencia `0-SQL` + Recálculo Instantáneo
1. **Funciones puras verificables (`lib/posInsumosHelper.ts`):**
   - `parsePortionGramsInput(rawGrams: string | number): { valid: boolean; grams: number; weightKg: number }`: valida enteros/decimales positivos en rango operativo (`10 <= grams <= 5000`) y convierte con precisión exacta `weightKg = Number((grams / 1000).toFixed(4))` (ej. `333` → `0.333`, `350` → `0.35`).
   - `applyPortionWeightKgToItem(item: PosCatalogItem, weightKg: number): PosCatalogItem`: retorna copia inmutable del ítem con `peso_estandar_porcion_kg: weightKg`.
2. **Endpoint compatible con `ADMIN`, `GESTOR` y `BODEGA` sin tocar `middleware.ts` (`app/api/costeo-diario/route.ts`):**
   - En `getCachedCatalog()` (`L343-345`), añadir `peso_estandar_porcion_kg, es_carne, tipo_medida` al `.select(...)` de `catalogo_insumos`.
   - En `POST /api/costeo-diario` (`L790+`), agregar acción atómica `action === 'UPDATE_INSUMO_PORTION_WEIGHT'` (recibiendo `{ insumo_id, peso_estandar_porcion_kg }`; validando UUID/ID no vacío y `0.01 <= peso_estandar_porcion_kg <= 5`):
     - Ejecuta `supabase.from('catalogo_insumos').update({ peso_estandar_porcion_kg, updated_at: new Date().toISOString() }).eq('id', insumo_id).select('id, nombre, peso_estandar_porcion_kg').single()` (cumple todos los `CHECK` constraints y `trg_sync_catalogo_insumos_fields` sin migración SQL).
     - Limpia `cachedCatalog = null`, `cacheCatalogExpiry = 0` y `cachedSheetsResponse = null` en `app/api/costeo-diario/route.ts`, e invoca `await bumpPosCatalogVersion(supabase)` (`@/lib/posCatalogCache`) para invalidar simultáneamente `GET /api/catalogo`.
3. **UI Inline y Recálculo Instantáneo `0ms` en Calculadora (`app/costeo-diario/pos/page.tsx`):**
   - **Estados nuevos junto a `editingPrice` (`L154-156`):** `editingPortionGrams` (`boolean`), `customPortionGrams` (`string`), `savingPortionGrams` (`boolean`). Resetear `editingPortionGrams = false` en `handleSelectInsumo` (`L374`) y en `Escape` (`L804`, `L818`, `L878`).
   - **Visibilidad en cabecera de calculadora (`L1925-1963`):** Cuando `!selectedItem.esPlatoVenta && eqOptionsForSelected.some((o) => o.isPortion)`, mostrar junto a `[Editar $]` el control inline:
     - Vista lectura: botón `Porc: {Math.round(getPortionWeightKgForPos(selectedItem) * 1000)}g [Editar g]` (`data-testid="costeo-edit-portion-grams-btn"`).
     - Vista edición: `<input data-testid="costeo-portion-grams-input" type="number" min={10} max={5000} step={1} ... />` + sufijo `g` + botón `OK` (`data-testid="costeo-portion-grams-save-btn"`), confirmando con `Enter` o clic en `OK` y cancelando con `Escape`.
   - **Efecto instantáneo (`0ms`) al confirmar nuevo gramaje (ej. `333g` → `350g`):**
     1. Guardar snapshot previo (`prevItem = selectedItem`, `prevCatalog = catalog`, `prevEq = selectedEq`, `prevDrafts = draftsByInsumoId[selectedItem.id]`) para rollback limpio si fallara la red.
     2. Actualizar `selectedItem` y `catalog` en memoria + `setCachedData('catalogo_insumos_list', nextCatalog)` con `peso_estandar_porcion_kg = weightKg`.
     3. Re-evaluar `nextEqOptions = getPosEquivalenceOptions(updatedItem)`: actualizar el chip `Porc (350g)` y, si `selectedEq?.isPortion` estaba seleccionado, reemplazar `selectedEq` por la nueva opción `porcion` (`factorToBase = weightKg`). Con esto, **`calculatedPreview` (`L433-443`) recalcula de inmediato en pantalla `= X.XX Kg` y `$XX.XXX COP`** para la expresión `expr` actual sin borrar los números digitados ni salir de la vista.
     4. Si existen medidas parciales no guardadas en `draftsByInsumoId[selectedItem.id]` con `eqId === 'porcion'`, recalcularlas con `buildDraftPartialFromInput` usando la nueva opción `porcion` para que el lote en curso también refleje el nuevo gramaje y subtotal `$ COP` (los registros históricos ya persistidos en `registros_costeo_cocina` no se alteran).
     5. Cerrar el input (`setEditingPortionGrams(false)`), devolver foco a `setFocusZone('CALC_UNITS')`, disparar `POST /api/costeo-diario` (`action: 'UPDATE_INSUMO_PORTION_WEIGHT'`) en background, notificar por `localStorage`/`BroadcastChannel('catalogo_sync_channel')` a `/costeo-diario`, y mostrar toast `✓ Porción actualizada a {grams}g`; en caso de error HTTP, revertir al snapshot previo y mostrar toast de error.

---

## 2. Lista Cerrada de Archivos a Tocar (5 archivos — `0` en Zona Congelada)

1. `lib/posInsumosHelper.ts` `[MODIFICAR]` — Helpers puros `parsePortionGramsInput` y `applyPortionWeightKgToItem` para validación y conversión `g ↔ Kg` sin lógica aritmética duplicada en JSX.
2. `app/api/costeo-diario/route.ts` `[MODIFICAR]` — Incluir `peso_estandar_porcion_kg` en `getCachedCatalog()` (`L344`) y añadir `action: 'UPDATE_INSUMO_PORTION_WEIGHT'` en `POST` con invalidación de `cachedCatalog` + `bumpPosCatalogVersion(supabase)`.
3. `app/costeo-diario/pos/page.tsx` `[MODIFICAR]` — Aislamiento completo de `PARALELO F4` al activar `F5` (cierre automático, ocultación de botón/panel e ignorar tecla `F4` con `onlyCounted` en deps), 7 columnas de `F5` con `min-w-[260px] w-[260px] shrink-0` en contenedor `overflow-x-auto`, y editor inline `[Editar g]` con persistencia BD y recálculo instantáneo de `Kg` y `$ COP`.
4. `app/costeo-diario/page.tsx` `[MODIFICAR]` — Aligeramiento de bordes/cajas redundantes con espaciado y divisores `1px` sutiles (preservando Light/Dark, scroll `flex-1 overflow-y-auto min-h-0` y estilos E2E `costeo-sheet-tab-*`), y filtrado `visibleCategoriesForView` (`displayItems.length >= 1`) ocultando el bloque completo cuando hay `0` conteos.
5. `tests/costeo-pos-keyboard.test.ts` `[MODIFICAR]` — Casos unitarios Vitest para `parsePortionGramsInput`, recálculo instantáneo de `Kg` y `$ COP` tras cambio de gramaje en `getPosEquivalenceOptions` + `buildDraftPartialFromInput`, e invariante de 7 columnas en `buildCountedTodayBoard`.

---

## 3. Verificación Explícita `0-SQL` y Matriz de No-Regresión

### 3.1. Verificación `0-SQL`
- **Cero archivos nuevos o editados en `supabase/migrations/*`.**
- La columna `public.catalogo_insumos.peso_estandar_porcion_kg` ya existe en producción, es leída por `GET /api/catalogo` (`select('*')` en `app/api/catalogo/route.ts:36`) y no choca con `trg_sync_catalogo_insumos_fields` (`20261206180000_...sql:281-308`) ni con los `CHECK` constraints de `medida_sistema` / `presentacion_compra` / `tipo_control_inventario`.

### 3.2. Matriz de No-Regresión
- **Zona Congelada POS / Tauri / APK / Middleware:** `git diff --name-only` confirmará `0` cambios fuera de los 5 archivos de la lista cerrada.
- **RBAC (`ADMIN`, `GESTOR`, `BODEGA`):** Al persistir vía `POST /api/costeo-diario` (`isCosteoRoute` autorizado en `middleware.ts:224, 232`), usuarios de Bodega con permiso de Ingreso Rápido pueden actualizar `[Editar g]` sin recibir `403 FORBIDDEN_ROLE` y sin tocar `middleware.ts`.
- **Integridad contable histórica:** Actualizar `peso_estandar_porcion_kg` recalcula la calculadora activa, el catálogo vivo y las medidas parciales aún en borrador (`draftsByInsumoId`), sin reescribir conteos históricos ya cerrados en `registros_costeo_cocina` ni alterar `rpc_sync_costeo_diario`.
- **Layout, Scroll y E2E existentes (`e2e/08-costeo-pos-teclado-y-paralelo.spec.ts`):**
  - Se conserva `flex-1 overflow-y-auto min-h-0` en `app/costeo-diario/page.tsx:3813`.
  - Se conservan todos los `data-testid` auditados (`costeo-parallel-panel`, `costeo-toggle-parallel`, `costeo-toggle-counted`, `costeo-f5-board`, `f5-col-*`, `costeo-sheet-weekday-badge`, `costeo-sheet-tab-*`, `liquidacion-mermas-btn`, `liquidacion-bodega-btn`) y los estilos `rgb(255, 255, 255)` / `0px` en `costeo-sheet-tab-BODEGA`.

---

## 4. Gates Obligatorios de Verificación y Cierre

Al ejecutar la implementación aprobada de este plan, se deberán pasar en verde los 3 gates:

1. **Gate 1 — TypeScript estricto (`tsc`):**
   ```powershell
   npm run typecheck
   ```
2. **Gate 2 — Suite unitaria (`vitest`):**
   ```powershell
   npx vitest run tests/costeo-pos-keyboard.test.ts
   ```
3. **Gate 3 — Compilación de producción Next.js (`next build`):**
   ```powershell
   npm run build
   ```
4. **Auditoría final de alcance (`git status --short`):** Verificar que únicamente aparezcan modificados los archivos de la Lista Cerrada (§2) y `0` archivos de la Zona Congelada (§0).

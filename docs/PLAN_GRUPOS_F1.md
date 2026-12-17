# PLAN DE TRABAJO ATÓMICO — ARQUITECTURA DE 3 NIVELES, GRUPOS EN F1 VENTAS Y MOTOR FSM (`CARBON -> HYDROGEN MEDIUM`)

> **Proyecto:** ELIANA POS / La Finca  
> **Documento:** `docs/PLAN_GRUPOS_F1.md`  
> **Alcance:** Web (Next.js 14), Escritorio Windows (Tauri 2.0 / Vite + Rust `:4545` + SQLite WAL) y Comandero Móvil Android (Capacitor APK / Vite).

---

## 1. Diagnóstico del Código y Esquema Actual

### 1.1 Hallazgos Reales en Base de Datos (Supabase PostgreSQL)
1. **`productos_venta` (Nivel 1 parcial):**
   - Ya posee `es_compuesto BOOLEAN NOT NULL DEFAULT false`, `precio_editable_pos BOOLEAN NOT NULL DEFAULT false`, `paso_menu_dia TEXT` y `orden_menu_dia INTEGER NOT NULL DEFAULT 100`.
   - **Faltantes:** `modo_precio TEXT NOT NULL DEFAULT 'PRECIO_PLATO_BASE'` (`'PRECIO_PLATO_BASE' | 'PRECIO_OPCION_PRINCIPAL'`) y `es_grupo_menu_dia BOOLEAN NOT NULL DEFAULT false` para distinguir canónicamente el grupo raíz `MENÚ DEL DÍA` frente a los demás platos compuestos que se listan en la pestaña `GRUPOS`.
   - **Datos reales verificados en catálogo activo:**
     - `Bandeja sola` ya existe con `id = '9bc2142b-3c7f-4cc3-9e17-13f82d1b0261'`, `codigo = '104'`, `categoria = 'PLATOS'`, `precio_total = 17000`, `tarifa_impoconsumo = 8`, `es_compuesto = false`. Se debe convertir mediante `UPDATE` in-place preservando intactos su `id`, `codigo`, `precio_total`, `tarifa_impoconsumo` e historial en `ventas_detalle`.
     - `Chuleta de cerdo` ya existe con `id = '7c0bc5d4-1de3-4cc3-ae8a-d1704c4d4306'`, `codigo = '14'`, `precio_total = 20000`.
     - Existen 14 porciones de `$7.000` marcadas históricamente con `paso_menu_dia = 'PROTEINA'`, lo que obligaba a `lib/menuDelDiaClassifier.ts` (`isMenuProteina20k`) a ignorarlas y filtrar por heurística los platos de `$20.000`.
2. **`pos_producto_grupos` (Nivel 2) y `pos_producto_grupo_opciones` (Nivel 3):**
   - Ambas tablas existen en producción con `0` registros actualmente (`existing_grupos = null`), lo que permite evolucionarlas sin riesgo de romper datos previos.
   - `pos_producto_grupos` tiene `id, producto_id, nombre, orden, obligatorio, min_selecciones, max_selecciones, created_at`. **Falta:** `es_paso_precio_principal BOOLEAN NOT NULL DEFAULT false` y `slug_paso TEXT` (opcional para identificar roles como `PROTEINA`, `PRINCIPIO`, `SOPA`, `LLEVAR`).
   - `pos_producto_grupo_opciones` tiene `id, grupo_id, producto_ref_id, insumo_ref_id, nombre, precio_adicional, disponible, orden, created_at`. **Falta:** `codigo_rapido TEXT` y restricción `CHECK (precio_adicional >= 0)` (mapeando limpiamente `precio_adicional <-> recargo_precio` y `disponible <-> activo` sin romper contratos existentes).
3. **Evidencia de ítems huérfanos en `pos_orden_items`:**
   - En producción existen registros reales como `Sopa de Ajiaco` (`codigo_producto = '00'`, `precio_unitario = 0`, `MENU_ROL = 'SOPA'`) insertados sin proteína asociada que tuvieron que ser `ANULADO` manualmente, porque el flujo actual (`useMenuDelDiaFlow` + `PosMenuDelDiaInline`) inserta filas independientes por cada clic de paso y permite cambiar de paso sin instancia padre activa.
4. **Bloqueo crítico descubierto en `rpc_abrir_o_agregar_orden`:**
   - En su definición PL/pgSQL actual, cuando `pv.id IS NOT NULL AND v_autorizado_por IS NULL`, el RPC fuerza `precio_unitario = pv.precio_total` si `x.precio_unitario` no coincide exactamente con `pv.precio_total` o `pv.precio_mayoreo`.
   - Consecuencias actuales: (a) cualquier plato compuesto con recargo (`pv.precio_total + SUM(recargos)`) pierde el recargo al persistirse; (b) `app/api/pos/route.ts` aplica un parche post-RPC (`zeroMenuItemIds`, líneas 1313–1339) para forzar a `$0` principios/sopas, parche que **no existe** en `app/api/pos/comandero-bridge/route.ts`.
5. **Falso positivo de PIN de Supervisor en `ACTUALIZAR_ITEM_PRECIO_CANTIDAD`:**
   - En `app/api/pos/route.ts` (líneas 2447–2453), cualquier cambio de `precio_unitario` dispara `requireSupervisor()`. Si al armar o retroceder en un menú `EN_CONSTRUCCION` cambia un recargo (ej. `Sancocho domingo +$1.000` -> `Sopa de pastas $0`), reutilizar esa acción bloquearía al cajero/mesero pidiendo PIN. Se requiere la acción específica `ACTUALIZAR_ITEM_GRUPO_ORDEN` permitida únicamente sobre ítems `PENDIENTE` y validada en servidor contra la jerarquía de grupos.

### 1.2 Hallazgos en Frontend, Sincronización LAN (`:4545`) y APK
- **Panel derecho F1 (`components/pos/PosAppShell.tsx`, líneas 1229–1249 y 3415–3513):** renderiza todas las categorías del catálogo (`['TODAS', 'MENÚ DEL DÍA', ...cats]`) y al tocar un plato `es_compuesto` abre el modal bloqueante `PosCompoundWizardModal.tsx`. El buscador (`handleCaptureSubmit`, líneas 1806–1839) no parsea `<codigo>x<cantidad>` ni contextualiza por pestaña activa.
- **Comandero (`components/comandero/ComanderoOrderScreen.tsx`, líneas 193–201 y 435–538):** repite todas las categorías en su barra horizontal, no soporta pestaña `GRUPOS` ni flujo inline de platos compuestos, ni selector rápido `x1..x5`.
- **Sincronización de catálogo en caliente (`app/api/pos/route.ts` + `rpc_pos_snapshot_delta` + `src-tauri/src/main.rs`):**
  - `GET /api/pos` solo adjunta `productos` (con `grupos_compuesto`) en `scope=full`, mientras el polling operativo usa `scope=live`.
  - `LanStore` (`src-tauri/src/main.rs`, líneas 377–463) y `LocalPosDb` (`src-tauri/src/local_db.rs`, tabla `kv_snapshot`) conservan íntegro el JSON de `productos` (sin filtrar campos desconocidos de cada objeto producto), y `read_state_for_caja_opts_since` solo omite `productos` cuando `lite_mode = true`. Añadiendo `catalog_version` en `rpc_pos_snapshot_delta` y en la raíz del estado LAN, todas las cajas y comanderos detectan cambios del configurador y recargan `productos` sin reiniciar.

### 1.3 Estrategia de Migración Sin Pérdida de Datos (`MENÚ DEL DÍA` y `BANDEJA SOLA`)
1. **Unificación a 1 fila `pos_orden_items` por `group_instance_id` (con retrocompatibilidad histórica):**
   - Cada instancia armada (`MENÚ DEL DÍA` o cualquier plato de `GRUPOS` como `BANDEJA SOLA`) se almacena como **una única fila** en `pos_orden_items` cuyo `componentes_compuesto` contiene el descriptor estructurado de la instancia (`group_instance_id`, `status`, `modo_precio`, `parent_producto_id` y las opciones elegidas por categoría) y cuyo `notas_comanda` sintetiza las selecciones legibles para cocina.
   - En `PRECIO_PLATO_BASE` (`BANDEJA SOLA`), `producto_id`, `codigo_producto` (`'104'`) y `nombre_producto` (`'Bandeja sola'`) son los del plato padre; `precio_unitario = pv.precio_total + SUM(recargos)`.
   - En `PRECIO_OPCION_PRINCIPAL` (`MENÚ DEL DÍA`), `producto_id`, `codigo_producto` (ej. `'14'`) y `nombre_producto` (ej. `'Chuleta de cerdo'`) provienen del `producto_ref_id` de la opción elegida en el paso `es_paso_precio_principal = true` (preservando Kardex, Impoconsumo y estadísticas por proteína en `ventas_detalle`), y `precio_unitario = opcion_principal.precio_base + SUM(recargos_otros_pasos)`.
   - `lib/thermal58Layout.ts` y `lib/menuDelDiaClassifier.ts` conservan lectura dual: renderizan tanto el nuevo formato unificado `GROUP_INSTANCE` como órdenes históricas multi-fila `MENU_GRUPO`.
2. **Migración automática del `MENÚ DEL DÍA` actual en SQL (idempotente):**
   - Crear/asegurar en `productos_venta` un registro contenedor `es_grupo_menu_dia = true`, `es_compuesto = true`, `modo_precio = 'PRECIO_OPCION_PRINCIPAL'`, `codigo = 'MENU-DIA'`, `nombre = 'MENÚ DEL DÍA'` (oculto de la grilla `TODAS` por ser contenedor lógico, dejando intactos todos los platos individuales de `$20.000` en `TODAS`).
   - Poblar sus 4 categorías en `pos_producto_grupos` y sus opciones en `pos_producto_grupo_opciones`:
     1. `PROTEÍNA` (`orden = 1`, `obligatorio = true`, `es_paso_precio_principal = true`): importa todos los ejecutivos activos de `$20.000` válidos en `productos_venta` (`producto_ref_id = pv.id`, `codigo_rapido = pv.codigo`, `precio_adicional = 0`).
     2. `PRINCIPIO` (`orden = 2`, `obligatorio = true`, `es_paso_precio_principal = false`): importa el arreglo JSONB actual `empresa_config.opciones_principio_detalles` (las 13 opciones actuales con sus recargos) + opción `Sin Principio` (`codigo_rapido = '00'`, `precio_adicional = 0`).
     3. `SOPA` (`orden = 3`, `obligatorio = true`, `es_paso_precio_principal = false`): opción `Sin Sopa` (`codigo_rapido = '00'`, `precio_adicional = 0`) + todas las entradas de `empresa_config.opciones_sopa_menu` (las 11 sopas actuales, preservando `Sancocho domingo` con `precio_adicional = 1000`).
     4. `LLEVAR / DESECHABLE` (`orden = 4`, `obligatorio = true`, `es_paso_precio_principal = false`): `En mesa` (`codigo_rapido = '00'`, `precio_adicional = 0`) y `Desechable (Para llevar)` (`codigo_rapido = 'DES'`, `precio_adicional = 1000`).
3. **Seed idempotente obligatorio de `BANDEJA SOLA`:**
   - Localizar en `productos_venta` el plato existente por `LOWER(TRIM(nombre)) = 'bandeja sola'` (`id = '9bc2142b-3c7f-4cc3-9e17-13f82d1b0261'`, `codigo = '104'`, `precio_total = 17000`); si en un entorno limpio no existiera, insertarlo con `codigo = '104'`, `precio_total = 17000`, `tarifa_impoconsumo = 8`.
   - Actualizar únicamente `es_compuesto = true`, `es_grupo_menu_dia = false`, `modo_precio = 'PRECIO_PLATO_BASE'` (sin tocar `id`, `codigo`, `precio_total` ni `tarifa_impoconsumo`).
   - Insertar (idempotente por `(producto_id, UPPER(nombre))`) la categoría `PROTEÍNAS` (`orden = 1`, `obligatorio = true`, `min_selecciones = 1`, `max_selecciones = 1`, `es_paso_precio_principal = false`) y las 17 opciones exactas con `precio_adicional = 0`, `disponible = true`, vinculando `producto_ref_id` y `codigo_rapido` cuando exista coincidencia inequívoca en `productos_venta`.

---

## 2. Contratos y Máquina de Estados (`posGroupComposerEngine.ts`)

### 2.1 Contratos TypeScript Exactos (`components/pos/types.ts` y `lib/posGroupComposerEngine.ts`)

```ts
export type ModoPrecioGrupo = 'PRECIO_PLATO_BASE' | 'PRECIO_OPCION_PRINCIPAL';

export type PosRootCatalogTab = 'TODAS' | 'MENU_DEL_DIA' | 'GRUPOS';

export type GroupInstanceStatus = 'EN_CONSTRUCCION' | 'COMPLETO';

export interface PosProductoGrupoOpcion {
  id: string;
  grupo_id: string;
  producto_ref_id?: string | null;       // alias BD -> productos_venta.id
  insumo_ref_id?: string | null;
  nombre: string;
  codigo_rapido?: string | null;
  precio_adicional: number;              // >= 0, default 0 (recargo_precio)
  disponible: boolean;                   // activo
  orden: number;
}

export interface PosProductoGrupo {
  id: string;
  producto_id: string;
  nombre: string;
  orden: number;
  obligatorio: boolean;
  min_selecciones: number;               // default 1
  max_selecciones: number;               // default 1
  es_paso_precio_principal?: boolean;    // true en paso 1 de PRECIO_OPCION_PRINCIPAL
  opciones: PosProductoGrupoOpcion[];
}

// Extensión sobre ProductoVenta existente:
export interface ProductoVentaGrupoFields {
  es_compuesto?: boolean;
  es_grupo_menu_dia?: boolean;           // true solo en el grupo raíz MENÚ DEL DÍA
  modo_precio?: ModoPrecioGrupo;         // default 'PRECIO_PLATO_BASE'
  grupos_compuesto?: PosProductoGrupo[];
}

export interface GroupSelectionEntry {
  grupo_id: string;
  grupo_nombre: string;
  grupo_orden: number;
  opcion_id: string;
  opcion_nombre: string;
  codigo_rapido?: string | null;
  producto_ref_id?: string | null;
  precio_base_opcion: number;            // usado si es_paso_precio_principal === true
  recargo_precio: number;                // >= 0
}

// Serialización compatible en PosOrdenItem.componentes_compuesto (JSONB):
export interface ComponenteCompuestoElegido {
  grupo: string;
  opcion: string;
  grupo_id?: string;
  grupo_orden?: number;
  opcion_id?: string;
  codigo_rapido?: string | null;
  producto_ref_id?: string | null;
  precio_adicional?: number;
  precio_base_opcion?: number;
  // Metadatos en entrada centinela grupo === '__GROUP_META__':
  group_instance_id?: string;
  parent_producto_id?: string;
  parent_nombre?: string;
  es_grupo_menu_dia?: boolean;
  modo_precio?: ModoPrecioGrupo;
  status?: GroupInstanceStatus;
}

export interface GroupComposerState {
  rootTab: PosRootCatalogTab;
  activeGroupProductId: string | null;   // En MENU_DEL_DIA apunta al grupo raíz; en GRUPOS apunta al plato abierto (null = grilla de grupos)
  activeCategoryId: string | null;       // Paso enfocado actualmente en el panel derecho
  activeGroupInstanceId: string | null;  // Apunta al PosOrdenItem.id (o group_instance_id) en edición
  queueInstanceIds: string[];            // Cola FIFO de instancias EN_CONSTRUCCION en la orden activa
  ManualBacktrackActive: boolean;        // true cuando el operador regresó a editar un paso ya elegido
}

export type ShortcutParseResult =
  | { kind: 'EXACT_LITERAL_CODE'; product: ProductoVenta; qty: 1 }
  | { kind: 'MULTIPLIED_CODE'; code: string; qty: 1 | 2 | 3 | 4 | 5 }
  | { kind: 'OUT_OF_RANGE_QTY'; code: string; attemptedQty: number }
  | { kind: 'PLAIN_QUERY'; query: string };
```

**Firmas puras obligatorias en `lib/posGroupComposerEngine.ts` (0 imports de Next.js o DOM):**
- `parseSearchShortcut(rawInput: string, catalog: ReadonlyArray<ProductoVenta>): ShortcutParseResult`
- `computeGroupInstancePricing(parent: ProductoVenta, selections: ReadonlyArray<GroupSelectionEntry>, catalogById: ReadonlyMap<string, ProductoVenta>): { resolvedProductoId: string; resolvedCodigo: string; resolvedNombre: string; precioUnitario: number; tarifaImpoconsumo: number }`
- `serializeGroupInstanceComponentes(meta: GroupInstanceMeta, selections: ReadonlyArray<GroupSelectionEntry>): ComponenteCompuestoElegido[]`
- `deserializeGroupInstanceFromItem(item: PosOrdenItem): ParsedGroupInstance | null`
- `buildCanonicalSelectionSignature(parentProductoId: string, selections: ReadonlyArray<GroupSelectionEntry>): string`
- `canConsolidatePendingItems(existing: PosOrdenItem, candidate: PosOrdenItem): boolean`
- `applyComposerOptionPick(params: ComposerPickParams): ComposerTransitionResult`
- `applyComposerBatchEnqueue(params: ComposerBatchParams): ComposerTransitionResult`
- `focusGroupInstanceFromTicket(state: GroupComposerState, item: PosOrdenItem, catalog: ReadonlyArray<ProductoVenta>): GroupComposerState`

### 2.2 Contrato de Sincronización (`rpc_pos_snapshot_delta`, `/api/pos`, `/api/pos/comandero-bridge` y `LanStore :4545`)
1. **`rpc_pos_snapshot_delta(p_fecha, p_since)`:**
   - Añade al JSON retornado la clave `'catalog_version'`:
     ```sql
     GREATEST(
       COALESCE((SELECT MAX(updated_at) FROM public.productos_venta), 'epoch'::timestamptz),
       COALESCE((SELECT MAX(created_at) FROM public.pos_producto_grupos), 'epoch'::timestamptz),
       COALESCE((SELECT MAX(created_at) FROM public.pos_producto_grupo_opciones), 'epoch'::timestamptz)
     )
     ```
   - Cuando `PosAppShell` o `comanderoLanClient` observa un `catalog_version` distinto al último aplicado en RAM, dispara automáticamente `scope=full` (o `GET /api/pos/comandero-bridge` sin `lite=1`) y ejecuta `lanSyncSnapshot(effectiveLanHost, data)` hacia `:4545`.
2. **Payload de `productos` en `GET /api/pos?scope=full`, `GET /api/pos/comandero-bridge` y `LanStore :4545` (`/lan/state`):**
   - Cada elemento de `productos[]` incluye `es_compuesto`, `es_grupo_menu_dia`, `modo_precio` y `grupos_compuesto: PosProductoGrupo[]` ordenados por `orden ASC`, cada uno con `opciones: PosProductoGrupoOpcion[]` ordenadas por `orden ASC`.
3. **Acciones POST nuevas/ajustadas en `/api/pos`, `/api/pos/comandero-bridge` y `LanStore::apply_and_queue_action` (`:4545`):**
   - `GUARDAR_GRUPO_CONFIGURABLE` (solo `ADMIN`/`GESTOR`, bloqueado en `COMANDERO`): recibe `{ producto_id?, crear_nuevo?: { nombre, codigo, precio_total, categoria, tarifa_impoconsumo }, es_compuesto, es_grupo_menu_dia, modo_precio, grupos: [...] }`, actualiza `productos_venta` sin alterar `id`/`codigo`/`precio_total` cuando convierte un plato existente, reemplaza categorías/opciones en transacción y toca `productos_venta.updated_at = NOW()` para incrementar `catalog_version`.
   - `ACTUALIZAR_ITEM_GRUPO_ORDEN` (permitido en Caja y Comandero solo si `estado_comanda === 'PENDIENTE'`): recibe `{ orden_id, item_id, producto_id, codigo_producto, nombre_producto, cantidad, precio_unitario, notas_comanda, componentes_compuesto }`, valida en servidor que el ítem esté `PENDIENTE` y que `precio_unitario` corresponda exactamente a `modo_precio` + recargos configurados en BD (sin pedir PIN de supervisor), actualiza `subtotal` e `impuesto_valor` (8% / 0%) y recalcula totales de la orden. En Rust `LanStore` (`apply_and_queue_action` y `apply_pending_overlay`), aplica la misma mutación optimista sobre `ordenes[].items[]` y recalcula `subtotal_bruto`, `impoconsumo` y `gran_total`.

### 2.3 Tabla de Verdad Determinista de la FSM y del Parser `codigoxcantidad`

| Escenario / Evento | Estado Previo | Entrada del Operador | Transición de Estado (`GroupComposerState`) | Efecto Exacto en Ticket (`PosOrdenItem[]`) |
| :--- | :--- | :--- | :--- | :--- |
| **1. Bloqueo Cero Huérfanos** | `rootTab='MENU_DEL_DIA'`, `activeGroupInstanceId=null` | Clic en tab paso `2. PRINCIPIO`, `3. SOPA` o `4. LLEVAR`, o intento de elegir opción sin instancia activa | Rechaza cambio de paso; mantiene `activeCategoryId = paso_1_proteina` y emite aviso `"Elige primero la Proteína para iniciar el Menú del Día"` | **0 mutaciones** (imposible insertar principios/sopas/desechables sueltos a `$0`) |
| **2. Inicio normal de `MENÚ DEL DÍA`** | `rootTab='MENU_DEL_DIA'`, `activeGroupInstanceId=null`, paso `PROTEÍNA` | Clic o `Enter` en `14` (`Chuleta de cerdo`, `$20.000`) | Crea `inst1` (`EN_CONSTRUCCION`), `activeGroupInstanceId = inst1`, `queueInstanceIds = [inst1]`, avanza `activeCategoryId -> PRINCIPIO` | Inserta 1 ítem `PENDIENTE` (`cód '14'`, `'Chuleta de cerdo'`, `$20.000`, `status='EN_CONSTRUCCION'`) |
| **3. Retroceso en `EN_CONSTRUCCION` (edita, NO duplica)** | `inst1` `EN_CONSTRUCCION` con `Proteína=Chuleta ($20k)` y `Sopa=Sancocho (+$1k)` -> `$21.000` | Clic manual en paso `1. PROTEÍNA` -> elige `Bistec hígado ($20k)`; luego clic en `3. SOPA` -> elige `Sopa de pastas ($0)` | Mantiene `activeGroupInstanceId = inst1`, actualiza selección de esa categoría en `inst1` y salta al primer paso obligatorio pendiente (o completa si ya están todos) | Ejecuta `ACTUALIZAR_ITEM_GRUPO_ORDEN` sobre **`inst1`**: reemplaza proteína a `Bistec hígado` y recalcula `precio_unitario` de `$21.000` a `$20.000`. **0 filas duplicadas** |
| **4. Atajo `14x2` en `MENÚ DEL DÍA`** | `rootTab='MENU_DEL_DIA'` | Escribe `14x2` + `Enter` | Crea `[inst1, inst2]` ambos `EN_CONSTRUCCION` con `Proteína=Chuleta`; `queueInstanceIds = [inst1, inst2]`; selecciona `activeGroupInstanceId = inst1` y ubica panel derecho en `2. PRINCIPIO` | Inserta 2 líneas independientes `PENDIENTE` (`MENÚ #1` y `MENÚ #2`, `cantidad = 1` c/u, `$20.000` c/u); resalta `MENÚ #1` en panel izquierdo |
| **5. Salto automático en cola (`Menu #1` -> `Menu #2`)** | `queueInstanceIds = [inst1, inst2]`, `activeGroupInstanceId = inst1` en paso `4. LLEVAR` | Elige `En mesa ($0)` para `inst1` | Marca `inst1` como `COMPLETO`, lo saca de `queueInstanceIds`, asigna automáticamente `activeGroupInstanceId = inst2` y posiciona panel derecho en `2. PRINCIPIO` (mostrando `Chuleta` precargada en paso 1) | `inst1` queda `COMPLETO` (`$20.000`); foco del ticket izquierdo pasa automáticamente a `inst2` |
| **6. Clic manual en ticket izquierdo** | `queueInstanceIds = [inst1, inst2]` (o menú ya `COMPLETO` pero aún `PENDIENTE`) | Clic manual del operador sobre `MENÚ #2` (o sobre `BANDEJA SOLA` `PENDIENTE`) en el panel izquierdo | `activeGroupInstanceId` apunta al ítem clicado; `rootTab` conmuta a `'MENU_DEL_DIA'` o `'GRUPOS'` (abriendo el plato padre) y posiciona el primer paso faltante (o paso 1 si estaba `COMPLETO`) | Cualquier cambio de opción subsecuente edita **exclusivamente** ese ítem seleccionado (bloqueado si `estado_comanda !== 'PENDIENTE'`) |
| **7. Grupo de 1 paso (`BANDEJA SOLA`) toque o `codigoxN`** | `rootTab='GRUPOS'`, dentro de `< GRUPOS / BANDEJA SOLA` (`PROTEÍNAS`) | Clic en `Costilla` (o código de opción `x3` + `Enter`) | Al tener 1 sola categoría obligatoria, nace directamente `COMPLETO`; permanece en `< GRUPOS / BANDEJA SOLA` listo para el siguiente toque | Agrega `Bandeja sola` (`cód '104'`, `$17.000`, `[PROTEÍNAS: Costilla]`) con `cantidad = 1` (o `3`). Si ya existe línea `PENDIENTE` idéntica (misma proteína y sin nota extra), consolida `cantidad` |
| **8. Código padre `xN` en `GRUPOS` (`104x2`)** | `rootTab='GRUPOS'` | Escribe `104x2` + `Enter` (`104` = `Bandeja sola`) | Abre `< GRUPOS / BANDEJA SOLA` (`PROTEÍNAS`), crea `[inst1, inst2]` en `EN_CONSTRUCCION` y enfoca `inst1` | Inserta 2 líneas `PENDIENTE` de `Bandeja sola` (`$17.000`) esperando selección de proteína #1 y #2 |
| **9. Anti-colisión literal (`2x1`) y rango `1..5`** | Cualquier pestaña | Escribe `2x1` (existe producto con `codigo === '2x1'`) o `14x6` / `14x0` | `2x1`: coincide primero por igualdad literal exacta (`qty = 1`). `14x6` / `14x0`: retorna `OUT_OF_RANGE_QTY` | `2x1` vende `1` unidad del producto `2x1`. `14x6` muestra aviso sutil `"Multiplicador permitido: x1 a x5"` y **no agrega nada** |

---

## 3. Plan de Trabajo Atómico para Hydrogen Medium (`WP-01` a `WP-09`)

### `WP-01` — Migración SQL de 3 Niveles, Seed Idempotente (`MENÚ DEL DÍA` + `BANDEJA SOLA`) y Ajuste de RPCs
- **Dependencias:** Ninguna.
- **Archivos exactos a crear / modificar:**
  - Crear: `supabase/migrations/20261217160000_grupos_f1_tres_niveles_y_bandeja_sola.sql`
- **Fuera de alcance:** Código TypeScript, React o Rust.
- **Pasos técnicos concretos:**
  1. En `productos_venta`, agregar `ADD COLUMN IF NOT EXISTS modo_precio TEXT NOT NULL DEFAULT 'PRECIO_PLATO_BASE' CHECK (modo_precio IN ('PRECIO_PLATO_BASE', 'PRECIO_OPCION_PRINCIPAL'))` y `ADD COLUMN IF NOT EXISTS es_grupo_menu_dia BOOLEAN NOT NULL DEFAULT false`, más índice único parcial `idx_productos_venta_unico_menu_dia ON public.productos_venta ((es_grupo_menu_dia)) WHERE es_grupo_menu_dia = true AND activo = true`.
  2. En `pos_producto_grupos`, agregar `ADD COLUMN IF NOT EXISTS es_paso_precio_principal BOOLEAN NOT NULL DEFAULT false` e índice `(producto_id, orden)`.
  3. En `pos_producto_grupo_opciones`, agregar `ADD COLUMN IF NOT EXISTS codigo_rapido TEXT`, asegurar `CHECK (precio_adicional >= 0)` e índice `(grupo_id, orden)`.
  4. Ejecutar bloque `DO $$ ... $$` idempotente para migrar `MENÚ DEL DÍA` sin pérdida de datos:
     - Asegurar fila contenedora `MENÚ DEL DÍA` (`codigo = 'MENU-DIA'`, `es_compuesto = true`, `es_grupo_menu_dia = true`, `modo_precio = 'PRECIO_OPCION_PRINCIPAL'`, `precio_total = 20000`, `tarifa_impoconsumo = 8`).
     - Crear/actualizar sus 4 grupos en `pos_producto_grupos`: `1. PROTEÍNA` (`orden=1`, `es_paso_precio_principal=true`), `2. PRINCIPIO` (`orden=2`), `3. SOPA` (`orden=3`), `4. LLEVAR / DESECHABLE` (`orden=4`).
     - Poblar `pos_producto_grupo_opciones` leyendo dinámicamente los platos ejecutivos activos de `$20.000` (excluyendo `BEBIDAS`/`LICORES`/`DESECHABLES`/`INSUMOS`, porciones y sopas), los objetos JSONB de `empresa_config` (`opciones_principio_detalles` y `opciones_sopa_menu`, conservando `Sancocho domingo` con `precio_adicional = 1000`), más `Sin Principio` (`00`), `Sin Sopa` (`00`), `En mesa` (`00`, `$0`) y `Desechable (Para llevar)` (`DES`, `$1000`).
  5. Ejecutar bloque `DO $$ ... $$` idempotente para **`BANDEJA SOLA`**:
     - Buscar plato existente en `productos_venta` con `LOWER(TRIM(nombre)) = 'bandeja sola'` (`codigo = '104'`, `$17.000`); si no existe, insertarlo. Actualizar **únicamente** `es_compuesto = true`, `es_grupo_menu_dia = false`, `modo_precio = 'PRECIO_PLATO_BASE'`.
     - Crear categoría `PROTEÍNAS` (`orden = 1`, `obligatorio = true`, `min_selecciones = 1`, `max_selecciones = 1`, `es_paso_precio_principal = false`) e insertar en orden `1..17` con `precio_adicional = 0` y `disponible = true` exactamente: `Hígado en Bisteck`, `Lomo asado`, `Carne molida`, `Chicharrón`, `Costilla`, `Costilla de res sudada`, `Morrillo encebollado`, `Pescado sudado`, `Pescado frito`, `Pollo apanado`, `Chuleta de pescado`, `Filete de pollo en salsa de cilantro`, `Carne de res a la criolla`, `Lomo de cerdo encebollado`, `Carne desmechada`, `Sobrebarriga a la criolla`, `Pollo en salsa de Champiñones`.
  6. Actualizar `rpc_abrir_o_agregar_orden(p_payload jsonb)`: permitir `x.precio_unitario` (>= 0) cuando `pv.es_compuesto = true` o cuando `jsonb_typeof(x.componentes_compuesto) = 'array' AND jsonb_array_length(x.componentes_compuesto) > 0`, manteniendo el candado de `pv.precio_total` para productos planos sin autorización.
  7. Actualizar `rpc_facturar_orden(p_payload jsonb)`: mantener intacta la fórmula de Impoconsumo 8% / excluido 0% y, en el CTE `qty_agg` de descuento de stock, incluir también cualquier `producto_ref_id` secundario referenciado dentro de `componentes_compuesto` cuyo producto en `productos_venta` tenga `controla_inventario = true` (evitando descontar dos veces el `i.producto_id` principal).
  8. Actualizar `rpc_pos_snapshot_delta(p_fecha, p_since)`: añadir `'catalog_version'` al `jsonb_build_object` de salida.
- **Comandos / Tests de verificación obligatorios:**
  - Aplicar migración sobre entorno de pruebas / Supabase y verificar con consulta SQL que `Bandeja sola` conserva `codigo = '104'`, `precio_total = 17000`, `es_compuesto = true`, `modo_precio = 'PRECIO_PLATO_BASE'` y `COUNT(opciones) = 17`, y que `MENÚ DEL DÍA` tiene sus 4 categorías pobladas.
  - `npx tsc --noEmit`

---

### `WP-02` — Contratos TypeScript, Motor Puro FSM (`posGroupComposerEngine.ts`) y Suite Vitest
- **Dependencias:** `WP-01`.
- **Archivos exactos a crear / modificar:**
  - Modificar: `components/pos/types.ts`
  - Crear: `lib/posGroupComposerEngine.ts`
  - Crear: `tests/posGroupComposerEngine.test.ts`
- **Fuera de alcance:** Componentes React, rutas API Next.js o Rust.
- **Pasos técnicos concretos:**
  1. En `components/pos/types.ts`, añadir `ModoPrecioGrupo`, `PosRootCatalogTab`, `GroupInstanceStatus`, `es_paso_precio_principal` en `PosProductoGrupo`, `codigo_rapido` en `PosProductoGrupoOpcion`, `es_grupo_menu_dia` y `modo_precio` en `ProductoVenta`, y los campos opcionales de metadatos de grupo en `ComponenteCompuestoElegido`.
  2. Crear `lib/posGroupComposerEngine.ts` como módulo 100% puro (sin `window`, `localStorage` ni `next/*`) implementando:
     - `parseSearchShortcut`: coincidencia literal exacta primero contra `productos_venta.codigo` (case-insensitive, protegiendo `2x1`), luego regex `^([A-Za-z0-9._-]+)[xX]([1-5])$`, y detección explícita de `^[A-Za-z0-9._-]+[xX](?:0|[6-9]|\d{2,})$` para retornar `OUT_OF_RANGE_QTY`.
     - Cálculo de precio según `PRECIO_PLATO_BASE` vs `PRECIO_OPCION_PRINCIPAL` + suma de `precio_adicional` de cada categoría seleccionada.
     - Regla de **Cero Huérfanos**: rechazar selección o salto a categoría secundaria cuando no existe `activeGroupInstanceId` válido con paso principal o instancia abierta.
     - Regla de **Retroceso sin duplicar**: reemplazar en `selections` la entrada de la misma `grupo_id` dentro del mismo `activeGroupInstanceId`, recalculando `precioUnitario` y `notasComanda` (`[Cat1: Op1 | Cat2: Op2]`).
     - Cola FIFO `queueInstanceIds` para múltiples instancias `EN_CONSTRUCCION` (ej. `14x2` o `104x2`): auto-avance a la siguiente instancia en su primer paso faltante al pasar la actual a `COMPLETO`, y re-enfoque directo al hacer clic manual sobre cualquier ítem del ticket.
     - Regla de no-fusión / consolidación segura (`canConsolidatePendingItems`): solo consolidar si ambos están `PENDIENTE`, ambos `COMPLETO`, mismo `producto_id`, misma firma canónica de `componentes_compuesto` y misma nota libre manual (`extraNote`). Jamás fusionar `PENDIENTE` con `COMANDADO`.
  3. Crear `tests/posGroupComposerEngine.test.ts` cubriendo exhaustivamente todos los casos de la Tabla de Verdad (Sección 2.3), incluyendo `BANDEJA SOLA` con sus 17 opciones a `$0`, `MENÚ DEL DÍA` con `Sancocho domingo +$1.000` y retroceso a `$0`, `14x2`, colisión `2x1`, bloqueo `14x6`, cero huérfanos y no-fusión con `COMANDADO`.
- **Comandos / Tests de verificación obligatorios:**
  - `npx tsc --noEmit`
  - `npx vitest run tests/posGroupComposerEngine.test.ts`

---

### `WP-03` — Backend API POS, Puente Comandero y Permisos Multi-Terminal
- **Dependencias:** `WP-01`, `WP-02`.
- **Archivos exactos a crear / modificar:**
  - Modificar: `lib/posMultiTerminal.ts`
  - Modificar: `app/api/pos/route.ts`
  - Modificar: `app/api/pos/comandero-bridge/route.ts`
- **Fuera de alcance:** Componentes visuales y Rust.
- **Pasos técnicos concretos:**
  1. En `lib/posMultiTerminal.ts`, agregar `GUARDAR_GRUPO_CONFIGURABLE` y `CONVERTIR_O_REVERTIR_GRUPO` a `COMANDERO_FORBIDDEN_ACTIONS`, manteniendo permitido `ACTUALIZAR_ITEM_GRUPO_ORDEN` para `COMANDERO` (sobre ítems `PENDIENTE`).
  2. En `app/api/pos/route.ts`:
     - En `GET` (`scope === 'full'`), incluir `modo_precio, es_grupo_menu_dia` en el `SELECT` de `productos_venta`, incluir `es_paso_precio_principal` de `pos_producto_grupos` y `codigo_rapido` de `pos_producto_grupo_opciones`, y exponer `catalogVersion` proveniente de `rpc_pos_snapshot_delta` tanto en `scope=full` como en `scope=live`/`delta` (incluyéndolo en la firma del `ETag`).
     - En `ABRIR_O_AGREGAR_ORDEN`, retirar el parche legacy `zeroMenuItemIds` una vez `rpc_abrir_o_agregar_orden` respeta los precios de `componentes_compuesto`.
     - Implementar `GUARDAR_GRUPO_CONFIGURABLE` y `CONVERTIR_O_REVERTIR_GRUPO` (protegidos con `requireManagerRole()`): persistir los 3 niveles sin modificar `id`, `codigo`, `precio_total` ni `tarifa_impoconsumo` de platos existentes convertidos; si el grupo editado es `es_grupo_menu_dia = true`, sincronizar también en espejo `empresa_config` (`opciones_principio_detalles`, `opciones_sopa_menu`) para compatibilidad total con cachés existentes.
     - Implementar `ACTUALIZAR_ITEM_GRUPO_ORDEN`: verificar que el ítem exista en `pos_orden_items` con `estado_comanda = 'PENDIENTE'`, validar en servidor el `precio_unitario` calculado desde `productos_venta` + `pos_producto_grupo_opciones` (rechazando con `422` precios adulterados, sin pedir PIN de supervisor para recargos legítimos de grupo), actualizar `producto_id`, `codigo_producto`, `nombre_producto`, `cantidad`, `precio_unitario`, `subtotal`, `tarifa_impuesto`, `impuesto_valor`, `notas_comanda`, `componentes_compuesto` y ejecutar `recalcularTotalesOrden(orden_id)`.
  3. En `app/api/pos/comandero-bridge/route.ts`:
     - En `GET` (`!lite`), incluir `modo_precio, es_grupo_menu_dia` en `productos_venta` y `catalogVersion` en respuestas `lite` y completas.
     - En `POST`, añadir soporte simétrico para `ACTUALIZAR_ITEM_GRUPO_ORDEN` respetando validación de titularidad de mesa (`isSameOwnerOrAdmin`), estado `PENDIENTE` y recálculo `recalcularOrdenBridge`. Eliminar el bloque duplicado de `APLICAR_RECARGO_MENU_DIA` (actualmente repetido en líneas 509 y 641).
- **Comandos / Tests de verificación obligatorios:**
  - `npx tsc --noEmit`
  - `npm run test:unit`

---

### `WP-04` — Paridad Desktop Windows: Rust `LanStore :4545` y SQLite Offline
- **Dependencias:** `WP-02`, `WP-03`.
- **Archivos exactos a crear / modificar:**
  - Modificar: `src-tauri/src/main.rs`
  - Modificar: `src-tauri/src/local_db.rs` (solo si se requiere test/helper de verificación de snapshot; conservar esquema `kv_snapshot` intacto)
- **Fuera de alcance:** Interfaz React y APK Android.
- **Pasos técnicos concretos:**
  1. En `src-tauri/src/main.rs`:
     - Añadir `"GUARDAR_GRUPO_CONFIGURABLE"` y `"CONVERTIR_O_REVERTIR_GRUPO"` a la lista de acciones bloqueadas para `rol_terminal == "COMANDERO"` en `LanStore::apply_and_queue_action`.
     - En `LanStore::read_state_for_caja_opts_since`, cuando `lite_mode == true` (que remueve `productos` para ahorrar ancho de banda en long-poll), **conservar explícitamente** `catalogVersion` en el JSON raíz para que los clientes LAN detecten cambios en grupos y pidan `/lan/state` completo (`lite=0`).
     - En `LanStore::write_state`, asegurar que `catalogVersion` entrante se persista en la raíz del snapshot y que `productos` entrantes (con `modo_precio`, `es_grupo_menu_dia` y `grupos_compuesto`) reemplacen limpiamente el catálogo previo en RAM y en SQLite `kv_snapshot`.
     - En `LanStore::apply_and_queue_action` y `LanStore::apply_pending_overlay`, implementar la rama `action == "ACTUALIZAR_ITEM_GRUPO_ORDEN"`: actualizar en `ordenes[].items[]` (solo si `estado_comanda == "PENDIENTE"`) los campos `producto_id`, `codigo_producto`, `nombre_producto`, `cantidad`, `precio_unitario`, `subtotal`, `tarifa_impuesto`, `impuesto_valor`, `notas_comanda` y `componentes_compuesto`, recalculando `subtotal_bruto`, `impoconsumo` y `gran_total` de la orden y encolando la operación en `pendingOps` / `sync_outbox` para drenado FIFO hacia Supabase.
  2. Agregar tests unitarios en Rust (`#[cfg(test)]` en `src-tauri/src/main.rs` o `local_db.rs`) verificando: (a) preservación íntegra de la jerarquía de 3 niveles (`modo_precio`, `grupos_compuesto`, `codigo_rapido`, `es_paso_precio_principal`) al pasar por `LanStore::write_state` y `LocalPosDb::save_snapshot_and_index`; (b) mutación y recálculo exacto de `ACTUALIZAR_ITEM_GRUPO_ORDEN` en modo offline/LAN.
- **Comandos / Tests de verificación obligatorios:**
  - `cargo test --manifest-path src-tauri/Cargo.toml`

---

### `WP-05` — Evolución del Módulo Configurador Dinámico de 3 Niveles (`PosMenuDelDiaAdminModal.tsx`)
- **Dependencias:** `WP-02`, `WP-03`, `WP-04`.
- **Archivos exactos a crear / modificar:**
  - Modificar: `components/pos/PosMenuDelDiaAdminModal.tsx`
  - Modificar: `components/pos/PosProductsModule.tsx`
- **Fuera de alcance:** Flujo de armado en ticket y Comandero APK.
- **Pasos técnicos concretos:**
  1. Evolucionar `components/pos/PosMenuDelDiaAdminModal.tsx` (sin usar ninguna API exclusiva de Next.js para mantener compatibilidad total con `vite.desktop.config.ts`) conservando su diseño ergonómico rápido de 2 columnas:
     - **Barra superior (Nivel 1 — Selector de Grupo / Plato):**
       - Chips horizontales de todos los grupos activos: primero `MENÚ DEL DÍA` (`es_grupo_menu_dia = true`), seguido de los platos compuestos (`BANDEJA SOLA`, etc.).
       - Selector de `modo_precio` del grupo activo (`PRECIO_PLATO_BASE` vs `PRECIO_OPCION_PRINCIPAL`) mostrando claramente el precio base intacto cuando aplica.
       - Botón **`+ Convertir plato en grupo`** (popover/buscador rápido por código o nombre sobre `productos_venta` no compuestos, que activa `es_compuesto = true` sin tocar su `id`, `codigo` ni `precio_total`), botón **`+ Crear nuevo grupo`** y acción **`Revertir / Desactivar grupo`** (pone `es_compuesto = false` en platos convertidos sin borrar el plato de `productos_venta`, bloqueado para el grupo raíz `MENÚ DEL DÍA`).
     - **Barra intermedia (Nivel 2 — Tabs de Categorías):**
       - Tabs dinámicos ordenados por `orden` + botón **`+ Nueva categoría`**, renombrado inline, reordenamiento `←`/`→`, toggle `Obligatorio`, `es_paso_precio_principal` (cuando `modo_precio === 'PRECIO_OPCION_PRINCIPAL'`) y eliminar categoría.
     - **Cuerpo de 2 columnas con scroll independiente (`flex-1 min-h-0 overflow-y-auto`, Nivel 3 — Opciones):**
       - **Columna Izquierda:** input rápido de nueva opción + código rápido opcional + recargo (`default 0`, `>= 0`) + botón `+ Agregar` (soportando `Enter` y **pegado múltiple multilínea** `onPaste` separando por saltos de línea/comas para cargar listas como las 17 proteínas en 1 segundo); lista de opciones con botones `↑`/`↓`, edición inline de `recargo_precio`, switch `activo` (`disponible`) y eliminar.
       - **Columna Derecha:** buscador en vivo del catálogo `productos_venta` por código/nombre con botón `+ Agregar` que vincula `producto_ref_id = p.id` y hereda `codigo_rapido = p.codigo`.
  2. **Sincronización inmediata al guardar:** invocar `POST /api/pos` (`GUARDAR_GRUPO_CONFIGURABLE`), refrescar estado POS (`fetchPosState('full')`), empujar el snapshot actualizado a `LanStore :4545` (`lanSyncSnapshot`) y emitir el evento global `eliana-grupos-updated` para que F1 Ventas y Comandero reflejen cambios al instante sin reiniciar.
  3. Conectar el modal evolucionado en `components/pos/PosProductsModule.tsx` (unificando el acceso de configuración de Menú y Grupos sin crear modales paralelos duplicados).
- **Comandos / Tests de verificación obligatorios:**
  - `npx tsc --noEmit`
  - `npm run test:unit`

---

### `WP-06` — Panel Derecho F1 Ventas en 3 Pestañas Raíz, Cola en Ticket y Buscador `codigoxcantidad`
- **Dependencias:** `WP-02`, `WP-03`, `WP-05`.
- **Archivos exactos a crear / modificar:**
  - Modificar: `components/pos/PosMenuDelDiaInline.tsx`
  - Modificar: `lib/posOptimisticEngine.ts`
  - Modificar: `hooks/pos/usePosOrderMutations.ts`
  - Modificar: `hooks/pos/usePosKeyboardNavigation.ts`
  - Modificar: `components/pos/PosAppShell.tsx`
- **Fuera de alcance:** Impresión térmica 58mm, KDS y Comandero Android APK.
- **Pasos técnicos concretos:**
  1. En `lib/posOptimisticEngine.ts`, agregar `updateOptimisticGroupItemInOrder(ordenes, ordenId, itemId, patch)` y actualizar `appendOptimisticItemToOrder` (o helper `appendOrConsolidateOptimisticItem`) usando `canConsolidatePendingItems` de `lib/posGroupComposerEngine.ts` para consolidar únicamente ítems `PENDIENTE` + `COMPLETO` idénticos sin notas distintas.
  2. Evolucionar `components/pos/PosMenuDelDiaInline.tsx` para operar impulsado por las categorías dinámicas (`PosProductoGrupo[]`) tanto del `MENÚ DEL DÍA` (4 pasos: `1. PROTEÍNA` -> `2. PRINCIPIO` -> `3. SOPA` -> `4. LLEVAR / DESECHABLE`) como de cualquier plato abierto en `GRUPOS`:
     - Cuando se usa desde `GRUPOS`, renderizar barra superior con breadcrumb clicable **`< GRUPOS / {plato.nombre}`** (ej. `< GRUPOS / BANDEJA SOLA`), precio acumulado en vivo y botón opcional de acceso rápido al configurador (`PosMenuDelDiaAdminModal`) si `canEditProducts` es `true`.
     - Si el grupo tiene 1 sola categoría (`BANDEJA SOLA` -> `PROTEÍNAS`), un clic/Enter sobre la opción completa el ítem al instante sin modales (`PosCompoundWizardModal` deja de invocarse en F1 Ventas). Si tiene 2+ categorías, avanza paso a paso enfocando una categoría a la vez, permitiendo clic en pasos previos para reemplazar sin duplicar y botón `Finalizar menú` si ya cuenta con al menos el paso principal seleccionado.
  3. En `components/pos/PosAppShell.tsx`:
     - Reemplazar `categoriasProductos` en el panel derecho de F1 Ventas para mostrar **EXCLUSIVAMENTE** las 3 pestañas raíz: **`TODAS`**, **`MENÚ DEL DÍA`** y **`GRUPOS`**.
     - En `TODAS`: listar todos los productos activos (`!p.es_grupo_menu_dia`) a su precio original; si en `TODAS` el usuario toca un plato con `es_compuesto = true` (ej. `Bandeja sola`), conmutar fluidamente el panel derecho a `GRUPOS -> Bandeja sola` (sin abrir `PosCompoundWizardModal`).
     - Integrar `GroupComposerState` (`lib/posGroupComposerEngine.ts`):
       - Clic manual en una fila de grupo/menú del ticket izquierdo (`PENDIENTE`) selecciona esa fila (`selectedItemId`), fija `activeGroupInstanceId` en ese ítem y sincroniza el panel derecho mostrando sus selecciones actuales para editarlo.
       - Visualizar en cada fila de grupo en el ticket izquierdo badge de estado (`EN CONSTRUCCIÓN · Falta Principio/Sopa` en ámbar vs `MENÚ #N` / `GRUPO` completo) y chips compactos de sus opciones seleccionadas.
     - En `handleCaptureSubmit` (buscador F1 Ventas), integrar `parseSearchShortcut`:
       - Anti-colisión literal primero (`2x1`), aviso sutil `notify('err', 'Usa multiplicador entre x1 y x5')` si `OUT_OF_RANGE_QTY`, y ejecución contextual en `MENÚ DEL DÍA` (`14x2` -> encola 2 menús con `Chuleta`, enfoca `Menu #1` en `PRINCIPIO`), en `GRUPOS` (opción `xN` consolida/agrega `N`; plato padre `104xN` encola `N` instancias) y en `TODAS` (`codigoxN` agrega/acumula `N` unidades en línea `PENDIENTE` sin notas distintas).
  4. Ajustar `hooks/pos/usePosOrderMutations.ts` (añadiendo mutación `handleActualizarItemGrupoOrden` hacia `ACTUALIZAR_ITEM_GRUPO_ORDEN`) y `hooks/pos/usePosKeyboardNavigation.ts` para navegación con flechas/`Enter`/`Escape` entre las 3 pestañas raíz, el breadcrumb `< GRUPOS / ...` y los pasos dinámicos.
- **Comandos / Tests de verificación obligatorios:**
  - `npx tsc --noEmit`
  - `npm run test:unit`

---

### `WP-07` — Tirilla Térmica 58mm/80mm, Clasificador Retrocompatible y Tablero KDS Cocina
- **Dependencias:** `WP-02`, `WP-06`.
- **Archivos exactos a crear / modificar:**
  - Modificar: `lib/menuDelDiaClassifier.ts`
  - Modificar: `lib/thermal58Layout.ts`
  - Modificar: `components/cocina/KitchenKanbanBoard.tsx`
  - Crear o actualizar: `tests/thermal58LayoutGroups.test.ts`
- **Fuera de alcance:** Comandero Android APK.
- **Pasos técnicos concretos:**
  1. En `lib/menuDelDiaClassifier.ts`, actualizar `sortAndGroupMenuDelDiaItems` y `extractMenuDiaMeta` para reconocer tanto ítems nuevos unificados (`__GROUP_META__` en `componentes_compuesto`) como órdenes históricas multi-fila (`MENU_GRUPO`), numerando secuencialmente `MENÚ DEL DÍA #1`, `MENÚ DEL DÍA #2`, etc.
  2. En `lib/thermal58Layout.ts` (`formatThermalItemsBlock58`):
     - Para ítems con `__GROUP_META__`:
       - Si `es_grupo_menu_dia === true`: imprimir encabezado `[MENÚ DEL DÍA]` (o `[MENÚ DEL DÍA #N]` cuando hay 2+), línea principal con cantidad, proteína y `subtotal` (oculto en comanda de cocina si `isComanda`), seguida de líneas indentadas `  + {Categoria}: {Opcion}` (mostrando `(+$1.000)` solo en recibo/precuenta cuando `recargo > 0`, sin desbordar 32 columnas en 58mm ni 42 en 80mm).
       - Si es otro grupo (`BANDEJA SOLA`): imprimir línea principal `1x Bandeja sola $17.000` seguida de cada selección `  + PROTEÍNAS: Costilla` y luego `* {nota_manual}` si existe (evitando duplicar el texto `[PROTEÍNAS: Costilla]` si ya se imprimió desde `componentesCompuesto`).
     - Conservar intacto el renderizado legacy para tickets históricos multi-fila.
  3. En `components/cocina/KitchenKanbanBoard.tsx`:
     - Renderizar de forma estructurada las opciones de `it.componentes_compuesto` debajo del nombre del plato (etiqueta `[MENÚ #N]` si aplica + lista clara de componentes elegidos `Principio`, `Sopa`, `Llevar` o `PROTEÍNAS: ...`) diferenciada visualmente de la observación libre de cocina (`Nota: sin cebolla...`).
  4. Crear `tests/thermal58LayoutGroups.test.ts` validando ancho máximo estricto `<= 32` columnas en 58mm para `BANDEJA SOLA` (incluyendo nombres largos como `Filete de pollo en salsa de cilantro` y `Pollo en salsa de Champiñones`), `MENÚ DEL DÍA` múltiple (`14x2`) con recargo `Sancocho domingo` y tickets legacy.
- **Comandos / Tests de verificación obligatorios:**
  - `npx tsc --noEmit`
  - `npx vitest run tests/thermal58LayoutGroups.test.ts`

---

### `WP-08` — Paridad Táctil en Comandero Android APK (`ComanderoOrderScreen.tsx`)
- **Dependencias:** `WP-02`, `WP-03`, `WP-06`, `WP-07`.
- **Archivos exactos a crear / modificar:**
  - Modificar: `components/comandero/ComanderoOrderScreen.tsx`
  - Modificar: `components/comandero/ComanderoMobileApp.tsx`
  - Modificar: `lib/comanderoLanClient.ts`
- **Fuera de alcance:** Modificaciones de esquema SQL.
- **Pasos técnicos concretos:**
  1. En `lib/comanderoLanClient.ts`:
     - Añadir `catalogVersion?: string` a `ComanderoLanState` y `normalizeStatePayload`.
     - Cuando un poll `lite=1` (LAN `:4545` o Cloud `/api/pos/comandero-bridge?lite=1`) devuelva un `catalogVersion` nuevo respecto al almacenado en memoria, disparar automáticamente una lectura completa (`lite: false`) para hidratar al instante nuevos grupos/opciones configurados en Caja sin cerrar la APK.
  2. En `components/comandero/ComanderoMobileApp.tsx`:
     - Conectar y pasar a `ComanderoOrderScreen` el handler `onUpdateGroupItem` que invoca `sendComanderoOpSmart(cfg, 'ACTUALIZAR_ITEM_GRUPO_ORDEN', payload)` y actualiza el estado optimista local de la orden activa.
  3. En `components/comandero/ComanderoOrderScreen.tsx` (cero imports de `next/*` para garantizar compilación limpia con `vite.comandero.config.ts`):
     - Reemplazar la barra de categorías por las **3 vistas raíz exclusivas**: **`TODAS`**, **`MENÚ DEL DÍA`** y **`GRUPOS`**.
     - Reutilizar exactamente `lib/posGroupComposerEngine.ts` para garantizar: invariante de cero huérfanos, retroceso que reemplaza sin duplicar, navegación `< GRUPOS / BANDEJA SOLA -> PROTEÍNAS` (1 toque completa `BANDEJA SOLA`), cola secuencial `Menu #1 -> Menu #2` con auto-avance y edición al tocar un menú `PENDIENTE` desde el resumen `Pedido (N)`.
     - Soportar el parser `<codigo>x<cantidad>` (`1..5`) en el buscador superior **más una píldora táctil rápida `x1 | x2 | x3 | x4 | x5`** (auto-reseteable a `x1` tras aplicar la selección) para que el mesero en móvil pueda encolar `2` menús con `Chuleta` o `3` `Bandeja sola` con un solo toque sin abrir teclado alfanumérico.
- **Comandos / Tests de verificación obligatorios:**
  - `npx tsc --noEmit`
  - `npm run test:unit`

---

### `WP-09` — Verificación Integral de Compilación Multi-Entorno (Web + Desktop Tauri + Comandero APK)
- **Dependencias:** `WP-01` a `WP-08`.
- **Archivos exactos a crear / modificar:**
  - Actualizar mapa vivo: `docs/PROJECT_CONTEXT.md` (documentando `lib/posGroupComposerEngine.ts`, las columnas de 3 niveles y la acción `ACTUALIZAR_ITEM_GRUPO_ORDEN`, manteniéndolo `< 350` líneas).
- **Fuera de alcance:** Nuevas features fuera de los Bloques A–F.
- **Pasos técnicos concretos:**
  1. Verificar ausencia total de imports exclusivos de Next.js (`next/navigation`, `next/headers`, `next/server`) en `lib/posGroupComposerEngine.ts`, `components/pos/*` y `components/comandero/*`.
  2. Ejecutar validación completa de tipos, suites unitarias (incluyendo `impoconsumoCalculator`, redondeo `$50 COP`, `posGroupComposerEngine` y `thermal58LayoutGroups`), tests Rust de `src-tauri`, build Next.js, build Vite Desktop (`vite.desktop.config.ts`) y build Vite Comandero (`vite.comandero.config.ts`).
- **Comandos / Tests de verificación obligatorios:**
  - `npx tsc --noEmit`
  - `npm run test:unit`
  - `cargo test --manifest-path src-tauri/Cargo.toml`
  - `npx vite build --config vite.desktop.config.ts`
  - `npx vite build --config vite.comandero.config.ts`
  - `npm run build`

---

## 4. Guion de Smoke Test en Piso de Venta

1. **Verificación de `BANDEJA SOLA` y Configurador en Vivo:** Abrir el configurador de Grupos, verificar que `Bandeja sola` conserva código `104` y precio `$17.000` (`PRECIO_PLATO_BASE`) con sus 17 proteínas a `$0`; editar temporalmente un recargo o activar/desactivar una opción, guardar y comprobar que F1 Ventas y Comandero APK reflejan el cambio automáticamente sin reiniciar.
2. **Navegación 3 Pestañas Raíz y Armado en 1 Toque (`GRUPOS`):** En F1 Ventas confirmar que el panel derecho solo muestra `TODAS`, `MENÚ DEL DÍA` y `GRUPOS`; entrar a `GRUPOS` -> `Bandeja sola` (verificando breadcrumb `< GRUPOS / Bandeja sola`), tocar `Costilla` y confirmar que agrega al instante `1x Bandeja sola` a `$17.000` con `[PROTEÍNAS: Costilla]` sin abrir modales.
3. **Invariante de Cero Huérfanos:** En ticket nuevo, ir a `MENÚ DEL DÍA` e intentar tocar el paso `2. PRINCIPIO` o `3. SOPA` antes de elegir proteína; confirmar que el sistema bloquea el salto, exige iniciar por `1. PROTEÍNA` y no agrega ningún ítem a `$0`.
4. **Retroceso sin Duplicar ni Recargo Pegado:** Iniciar un `MENÚ DEL DÍA` con `Chuleta de cerdo` (`$20.000`), elegir `Frijoles` y `Sancocho domingo` (`+$1.000` -> `$21.000`); antes de finalizar, regresar manualmente a `1. PROTEÍNA` para cambiar a `Bistec higado` y a `3. SOPA` para cambiar a `Sopa de pastas` (`$0`), verificando que sigue existiendo **1 solo menú** y su precio baja exactamente a `$20.000`.
5. **Cola Múltiple `14x2` y Selección Manual en Ticket:** En `MENÚ DEL DÍA`, escribir `14x2` + `Enter`; confirmar que nacen `MENÚ #1` y `MENÚ #2` con `Chuleta de cerdo`, el foco queda en `MENÚ #1` paso `2. PRINCIPIO`, al completar `MENÚ #1` salta solo a `MENÚ #2` en `2. PRINCIPIO`, y al hacer clic manual sobre `MENÚ #1` en el ticket izquierdo el panel derecho carga y edita únicamente `MENÚ #1`.
6. **Anti-colisión `2x1` y Límite `1..5`:** Probar en el buscador un código con `x` literal (ej. `2x1`, debe vender `1` unidad del código literal si existe), `14x6` (debe mostrar aviso `x1 a x5` y no agregar nada) y en `TODAS` un código de bebida `x3` (debe acumular `3` unidades en la misma línea `PENDIENTE`).
7. **Comanda `F6`, KDS, Tirilla 58mm y No-Fusión:** Presionar `F6` (`Comandar`), verificar en KDS (`KitchenKanbanBoard`) y en tirilla 58mm que se imprimen legibles sin cortar palabras ni superar 32 columnas; luego agregar otra `Bandeja sola` con `Costilla` y confirmar que nace como nueva línea `PENDIENTE` sin fusionarse con la ya `COMANDADO` ni con otra de proteína distinta.
8. **Paridad Comandero APK, LAN `:4545` y Facturación `F12`:** En Comandero APK usar el selector táctil `x2` en `MENÚ DEL DÍA` / `GRUPOS` y enviar comanda hacia Caja Principal Desktop (`:4545`); finalmente cobrar la cuenta con `F12` en efectivo verificando discriminación exacta de Impoconsumo `8%` y redondeo de vueltas a `$50 COP`.

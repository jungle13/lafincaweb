# AUDITORÍA ARQUITECTÓNICA Y PLAN DE EJECUCIÓN — CATÁLOGO UNIFICADO, USUARIOS+CLIENTES, SINCRONIZACIÓN WEB↔DESKTOP↔`:4545` Y LIMPIEZA DE NAVEGACIÓN

> **Proyecto:** ELIANA POS / La Finca  
> **Rol Autor:** Arquitecto Principal (Carbon) → **Ejecutor Destino:** Helium Medium  
> **Referencia Canónica:** `docs/PROJECT_CONTEXT.md`  
> **Política de Esquema:** **Cero migraciones SQL** (reutilización 100% de tablas y columnas existentes en producción).

---

## 1. DIAGNÓSTICO FORENSE EXACTO (`archivo:línea`)

### 1.1 Frente 1 — Catálogo Productos POS, Insumos, Categorías y Grupos (Causa exacta de `217` vs `161` = `56` productos fuera)

1. **Tabla real compartida de productos (`public.productos_venta`), pero filtros y borrados divergentes:**
   - **POS Desktop (`F1` / `F3`)**: `GET /api/pos?scope=full` (`app/api/pos/route.ts:425-429`) consulta `productos_venta` filtrando `.eq('activo', true)` e hidrata `grupos_compuesto` cruzando `pos_producto_grupos` y `pos_producto_grupo_opciones` (`app/api/pos/route.ts:453-476`). Al eliminar en POS (`ELIMINAR_PRODUCTO_POS`, `app/api/pos/route.ts:4862-4870`), hace **soft-delete** (`activo: false`).
   - **Web `Catálogo Productos POS` (`/productos-venta`)**: `GET /api/productos-venta` (`app/api/productos-venta/route.ts:16-21`) hace `SELECT * FROM productos_venta` **sin filtrar `activo = true`**, y `DELETE /api/productos-venta` (`app/api/productos-venta/route.ts:208-221`) ejecuta **hard-delete** (`.delete().eq('id', id)`), lo que falla con error FK `23503` si el producto tiene historial en `pos_orden_items` o `recetas_detalle`.
2. **Por qué existen `56` productos fuera de las pestañas (`Todos (217)` vs `96 + 60 + 0 + 5 = 161`):**
   - `app/productos-venta/page.tsx:43-76` tiene **quemadas en código** dos constantes estáticas desconectadas de la BD:
     - `CATEGORIAS_PRODUCTOS = ['PLATOS', 'BEBIDAS', 'ACOMPAÑAMIENTOS', 'OTROS']` (`líneas 43-48`).
     - `SUBCATEGORIAS_PLATOS = ['MENU DEL DIA', 'DESAYUNOS', 'FRIJOLADAS', 'BANDEJAS PAISAS', 'TAMALES', 'PLATOS A LA CARTA']` (`líneas 50-57`).
   - Mientras tanto, el POS consume la tabla dinámica real **`public.pos_categorias`** (`id`, `nombre`, `es_inventariable`, `requiere_comanda`, `orden`, `activa`) vía `app/api/pos/route.ts:447`, `app/api/admin-pos/categorias/route.ts:23-28` y `components/pos/PosProductsModule.tsx:72-79`.
   - En la migración `supabase/migrations/20261202170000_pos_v1_5_0_menu_dia_crm_domicilios_y_auditoria_cajon.sql:62-70`, la categoría `ACOMPAÑAMIENTOS` fue renombrada en BD a **`ENTRADAS`** tanto en `pos_categorias` como en `productos_venta`. Por eso la pestaña quemada `Acompañamientos` marca **`(0)`**, y los **56 productos** clasificados en categorías reales del POS (`ENTRADAS`, `DESECHABLES`, `PORCIONES`, `SOPAS`, `MENÚ DEL DÍA`, `JUGOS`, etc.) quedan invisibles fuera de `Todos (217)`.
   - Peor aún: al abrir `openEditModal` en `app/productos-venta/page.tsx:611-631` sobre cualquiera de esos 56 productos, el `<select>` solo renderiza las 4 opciones quemadas, forzando o corrompiendo su categoría al guardar.
   - **Impacto al reemplazar las listas quemadas por `pos_categorias`:** Ningún producto existente pierde datos; por el contrario, los 56 productos aparecen inmediatamente bajo su categoría real (`ENTRADAS`, `DESECHABLES`, etc.), y cualquier valor `productos_venta.categoria` legado que aún no tenga fila en `pos_categorias` se renderiza dinámicamente como chip derivado (igual que hace `PosProductsModule.tsx:72-79`) con opción 1-clic de normalizarlo.
3. **Bugs adicionales en creación/edición Web de productos y categorías:**
   - **Bug tributario `0 || 8.0`:** En `app/api/productos-venta/route.ts:80,91,147`, `parseFloat(tarifa_impoconsumo) || 8.0` convierte **`0` (`0%` excluido)** en **`8.0%`**, y el modal Web (`app/productos-venta/page.tsx:156-158, 664-705`) tiene quemado `8.0%` sin selector `8%` / `0%`, sin `requiere_comanda`, sin vínculo `insumo_id` (`KARDEX_POS` para bebidas/empacados/desechables) y sin edición rápida inline de precio. Asimismo, `GUARDAR_PRODUCTO_POS` (`app/api/pos/route.ts:4839`) divide fijo entre `1.08` ignorando `tarifa_impoconsumo`.
   - **Categorías incompletas en API Admin:** `app/api/admin-pos/categorias/route.ts:48-56, 88-93` no expone ni actualiza `requiere_comanda` ni `activa` en `pos_categorias`, usa `isAdminReq` solo por cookie (sin Bearer Desktop ni rol `GESTOR`), y `DELETE` (`línea 128`) borra en duro sin proteger productos asociados.
   - **Grupos y Menú del Día encerrados en POS Desktop:** Las tablas reales son `pos_producto_grupos` (`id`, `producto_id`, `nombre`, `orden`, `obligatorio`, `min_selecciones`, `max_selecciones`, `es_paso_precio_principal`), `pos_producto_grupo_opciones` (`id`, `grupo_id`, `producto_ref_id`, `insumo_ref_id`, `nombre`, `codigo_rapido`, `precio_adicional`, `disponible`, `orden`), flags en `productos_venta` (`es_compuesto`, `es_grupo_menu_dia`, `modo_precio`, `precio_editable_pos`, `paso_menu_dia`, `orden_menu_dia`) y espejo en `empresa_config` (`opciones_principio_detalles`, `opciones_sopa_menu`). Su editor completo (`components/pos/PosMenuDelDiaAdminModal.tsx:1-1474`, libre de `next/*`) solo es accesible entrando a `/pos` → `F3 Productos` (`PosProductsModule.tsx:290-308`), **sin acceso desde la Web**.
   - **Insumos (`public.catalogo_insumos`):** Gestionados en `app/catalogo/page.tsx` (`/catalogo`, `"Maestro de Insumos"`) y `app/api/catalogo/route.ts` con jerarquía `categorias_principales` → `subcategorias` y vínculo 1:1 opcional `productos_venta.insumo_id` (`tipo_control_inventario = 'KARDEX_POS'`). Funciona bien a nivel contable/bodega, pero carece de navegación contigua bidireccional con `/productos-venta` y `/recetas`, generando confusión entre *insumo de preparación* vs *producto de venta directa*.

---

### 1.2 Frente 2 — Fragmentación de Usuarios (Todos los Roles) y Clientes

1. **Usuarios del sistema (`public.libro_caja_usuarios` + `public.pos_cargos` + `DEFAULT_SERVER_USERS`):**
   - No existe tabla separada `pos_meseros`; todos los perfiles operativos y administrativos residen en **`libro_caja_usuarios`** (`id`, `username`, `nombre_cajero`, `rol`, `rol_sistema`, `cargo_area`, `permisos_override`, `password_pin`, `password_sistema`, `pos_pin`, `telefono`, `correo`, `caja_predeterminada`, `activo`) gobernados por **`pos_cargos`** (`supabase/migrations/20261201223000_cargos_rbac_y_usuarios_v1_2_0.sql:11-54`), más el fallback en memoria `DEFAULT_SERVER_USERS` (`lib/authServer.ts:40-45`, inyectado como `srv:<username>` en `app/api/pos/route.ts:526-552`).
   - **Fragmentación actual en 3 pantallas Web distintas:**
     1. `app/operarios/page.tsx:27-464` (`/operarios`, tarjeta en Hub Desktop `config/pos-release-manifest.json:191-205` y `app/page.tsx:214-222`, pero **ausente en `Sidebar.tsx`**): exige `telefono` y `correo` como `required` (`líneas 341, 353`), impidiendo crear rápido un mesero/cocinero sin correo; mantiene estado muerto `rolSistema` (`línea 43`) que el backend ignora.
     2. `app/admin-pos/page.tsx:394-473, 815-868` (`/admin-pos` → pestaña `PERSONAL`): tabla duplicada sobre `/api/operarios` sin buscador, sin filtro por cargo y **sin switch `activo`/`inactivo` en su modal de edición** (`líneas 845-861`).
     3. `components/admin-pos/AdminCargosAccesosTab.tsx:273-331` (`/admin-pos` → pestaña `ACCESOS`): tercera tabla de usuarios dedicada únicamente a cambiar cargo y clave.
   - **Unificación de PIN vs Contraseña:** `POST/PUT /api/operarios` (`app/api/operarios/route.ts:107-109, 196-198`) escribe el mismo valor en `password_pin`, `password_sistema` y `pos_pin`, sin permitir opcionalmente diferenciar `password_sistema` (login Web/Desktop) de `pos_pin` (PIN rápido 4+ dígitos en Comandera/Supervisor) cuando un administrador desea contraseña larga Web y PIN numérico corto en POS.
2. **Clientes (`public.pos_clientes` vs `public.crm_clientes`):**
   - `crm_clientes` (`app/crm/page.tsx`) es exclusivo para cotizaciones/pedidos programados B2B, mientras que **`pos_clientes`** (`id`, `nombre`, `telefono`, `telefono_normalizado`, `direccion`, `barrio`, `correo`, `notas`, `etiqueta`, `activo`, `total_pedidos`, `total_comprado`, `ultima_compra_at`, `updated_at`) es la fuente maestra operativa para Domicilios y Cartera/Crédito (`F12` y `Shift+F5`).
   - En POS Desktop existe `components/pos/PosClientsModuleView.tsx:1-860` (`Shift+F9`), completo con buscador, filtros (`ACTIVOS`, `CON_SALDO`, `INACTIVOS`, `TODOS`), cruce de saldo de cartera (`getClienteSaldoCartera`) y protección `saldoCartera > 0`.
   - En cambio, en la Web (`app/admin-pos/page.tsx:596-659, 937-971`), la pestaña `CLIENTES` es una tabla rudimentaria **sin buscador**, **sin columna ni filtro de saldo en cartera**, **sin estado/switch `activo`**, cuyo endpoint `app/api/admin-pos/clientes/route.ts:14-19` bloquea a `GESTOR` y tokens Bearer Desktop, y **no propaga cambios** a POS/`:4545`.

---

### 1.3 Frente 3 — Brechas de Sincronización Web ↔ Desktop POS ↔ `LanStore :4545` ↔ Comanderas

1. **Caché de servidor incompleta y huérfana de invalidación (`lib/posCatalogCache.ts:1-30`):**
   - Solo almacena `cajasCatalogo` y `dispositivos` (`ttlMs = 30_000`) y **únicamente** es invalidada en `app/api/admin-pos/cajas/route.ts:162,194,228` y `app/api/admin-pos/dispositivos/route.ts:151,283,347,378,444,481`.
   - `app/api/catalogo/route.ts:13-20` mantiene su propia caché aislada (`cachedCatalog`, TTL `60s` + `Cache-Control: public, s-maxage=30, stale-while-revalidate=120` en `línea 31, 85`) que `CREAR_INSUMO_RAPIDO_POS` (`app/api/pos/route.ts:3219`) jamás invalida.
   - `app/api/recetas/route.ts:7` mantiene `cachedRecetasDefault` sin invalidación al editar `productos_venta` o `catalogo_insumos`.
2. **`catalogVersion` y `sigSource` ETag ciegos a la mayoría de mutaciones (`app/api/pos/route.ts:326, 996-1012` y `app/api/pos/comandero-bridge/route.ts:158-171`):**
   - `rpc_pos_snapshot_delta` (`supabase/migrations/20261217160000_grupos_f1_tres_niveles_y_bandeja_sola.sql:1092-1096`) calcula `v_catalog_version` **solo** con `GREATEST(MAX(productos_venta.updated_at), MAX(pos_producto_grupos.created_at), MAX(pos_producto_grupo_opciones.created_at))`. Si entra al bloque fallback (`app/api/pos/route.ts:327-396`), `catalogVersion` queda en `null`.
   - **Mutaciones que NO cambian `catalogVersion` ni `ETag`:**
     - `GUARDAR_PRODUCTO_POS` (`app/api/pos/route.ts:4833-4858`), `ELIMINAR_PRODUCTO_POS` (`línea 4867`) y `AJUSTAR_INVENTARIO_POS` (`línea 4899`): **no escriben `updated_at`** en `productos_venta`.
     - `PUT /api/admin-pos/categorias` (`app/api/admin-pos/categorias/route.ts:98-107`): renombra `productos_venta.categoria` **sin actualizar `updated_at`**, y `POST/PUT/DELETE` en `pos_categorias` no entran en `catalogVersion`.
     - `DELETE /api/productos-venta` (`app/api/productos-venta/route.ts:217`): un `DELETE` físico jamás incrementa `MAX(updated_at)`.
     - Toda mutación en **`libro_caja_usuarios`** (`/api/operarios`), **`pos_cargos`** (`/api/admin-pos/cargos`), **`pos_clientes`** (`/api/admin-pos/clientes` y `*_CLIENTE_POS`), **`catalogo_insumos`** (`/api/catalogo` y `CREAR_INSUMO_RAPIDO_POS`), **`pos_zonas`** (`/api/admin-pos/zonas-mesas`) y **`empresa_config`** (`GUARDAR_OPCIONES_MENU_DIA`, `/api/empresa`): **ninguna** participa en `catalogVersion`. En consecuencia, `GET /api/pos?scope=live` responde `304 Not Modified` (o el mismo `catalogVersion`) y Comanderas en `lite=1` nunca descargan nuevos meseros, PINs, precios ni categorías.
3. **3 Bugs de propagación en Cliente Desktop (`PosAppShell.tsx` y `pos-desktop/main.tsx`) hacia `LanStore :4545`:**
   - **Bug A — Sobrescritura prematura de `lastCatalogVersionRef` + throttle `1500ms` (`components/pos/PosAppShell.tsx:860-871, 955-957`):** Cuando `scope=live` trae un `incomingCatalogVer` nuevo, la línea `865` asigna `lastCatalogVersionRef.current = incomingCatalogVer` **antes** de que `fetchPosState('full')` se ejecute, y la línea `867` llama `fetchPosStateRef.current?.('full')` **sin `{ force: true }`**. Si `Date.now() - lastFetchFullAtRef.current < 1500` (`línea 955`), o `mustBlockCloud` está activo (`línea 1024`), o la petición `full` falla transitoriamente, el refresco se descarta y **nunca se reintenta** porque `lastCatalogVersionRef` ya quedó igualado.
   - **Bug B — Caja Principal en Hub Desktop o Standby no sincroniza `LanStore :4545` (`pos-desktop/main.tsx:285-344`):** Cuando el administrador sale al Hub Desktop (`viewMode === 'HUB'`) para abrir ventanas de la Suite Web y editar precios/usuarios, `PosAppShell` se desmonta. El worker `pollPrincipalKeepalive` (`línea 292`) solo pide `scope=live`, ignora `catalogVersion` y **nunca** pide `scope=full` ni llama `lanSyncSnapshot('127.0.0.1:4545', ...)`. Por tanto, `LanStore :4545` (`lanVersion` / `wait_for_change` en `src-tauri/src/main.rs:564, 918, 9403`) no se entera y las Cajas Secundarias / Comanderas LAN siguen viendo el catálogo viejo.
   - **Bug C — Caché `OFFLINE_USERS_KEY` desactualizada tras cambios de clave/estado en Web (`lib/posApiClient.ts:338-366, 419-436`):** `eliana_offline_users_v1` solo se escribe durante `/api/auth/login`. Si en Web se desactiva un usuario o cambia su PIN/clave, `scope=full` actualiza `operarios`, pero `OFFLINE_USERS_KEY` conserva credenciales viejas hasta el próximo login online.

---

### 1.4 Frente 4 — Inventario Completo de `"Torre de Control"` y `"Administración POS y Tributaria"`

1. **Referencias exactas a `"Torre de Control"` / `MONITOREO`:**
   - `app/admin-pos/page.tsx:22`: `import PosMonitoringDashboard from '@/components/pos/PosMonitoringDashboard';`
   - `app/admin-pos/page.tsx:28`: `type AdminTab = 'MONITOREO' | 'CAJAS' | ...`
   - `app/admin-pos/page.tsx:198`: `{ id: 'MONITOREO', label: 'Torre de Control', icon: Activity },`
   - `app/admin-pos/page.tsx:236-237`: `{tab === 'MONITOREO' && <PosMonitoringDashboard />}`
   - `components/pos/PosMonitoringDashboard.tsx:224, 236`: textos `"Cargando Torre de Control..."` y `"Torre de Control en Vivo (...)"` (componente queda sin uso activo en navegación; no existe ruta `app/torre-de-control` ni `app/monitoreo`, solo `app/api/admin-pos/monitoreo/route.ts`).
   - `config/pos-release-manifest.json:225, 233`: subtítulo y descripción de `ADMIN_POS` mencionan `"monitoreo"` / `"monitoreo en vivo"`.
   - **Redirección segura por URL directa:** En `next.config.mjs:4-12` agregar redirecciones `/torre-de-control` y `/monitoreo` → `/admin-pos`, y en `app/admin-pos/page.tsx` si entran con `?tab=MONITOREO` o `?tab=torre-de-control`, normalizar `tab` a `'CAJAS'` limpiando el query param con `window.history.replaceState` (cero `404`, cero pestañas muertas).
2. **Referencias exactas a `"Administración POS y Tributaria"` (y títulos relacionados):**
   - `components/layout/Sidebar.tsx:94`: `{ label: 'Administración POS y Tributaria', href: '/admin-pos', ... }` → cambiar a **`'Administración POS'`**.
   - `components/layout/TopHeader.tsx:33`: `'/admin-pos': 'Administración POS y Tributaria'` → cambiar a **`'Administración POS'`**.
   - `app/admin-pos/page.tsx:175`: `<h1>Administración del Punto POS</h1>` → unificar a **`Administración POS`**.
   - *Verificación de no-regresión:* `app/page.tsx:225` y `config/pos-release-manifest.json:222` ya usan `"Administración POS"`. Las menciones en `components/informes/ReportsStudioView.tsx:368` (comentario JSX en Informes) y `app/proveedores/nuevo/page.tsx:106` (texto descriptivo de RUT proveedor) pertenecen a contabilidad/proveedores y **no** se tocan, al igual que `lib/impoconsumoCalculator.ts` y `lib/colombianTaxEngine.ts`.

---

## 2. ARQUITECTURA OBJETIVO (CERO MIGRACIONES SQL, CERO PANTALLAS DUPLICADAS)

```mermaid
flowchart LR
  subgraph WebSuite["Web Suite / Ventanas Admin Desktop"]
    PV["/productos-venta\nTabs: Productos | Categorías POS | Grupos y Menú"]
    CAT["/catalogo\nMaestro de Insumos"]
    ADM["/admin-pos (Administración POS)\nTabs: Cajas | Dispositivos | Usuarios y Roles | Mesas | Clientes"]
  end

  subgraph CloudAPI["Next.js API + Supabase (Fuente Única)"]
    BUMP["bumpPosCatalogVersion()\nActualiza empresa_config.updated_at\n+ invalidatePosCatalogCache()"]
    VER["getPosCatalogVersionCached() (TTL 2s)\nSHA-1 determinístico: productos + categorías +\ngrupos/opciones + insumos + usuarios/cargos + clientes + zonas"]
    POSAPI["GET /api/pos?scope=live & full\nETag + Cache-Control: private, no-cache\nGET /api/pos/comandero-bridge"]
  end

  subgraph LocalLAN["Escritorio Tauri & Red Local :4545"]
    SHELL["PosAppShell + Hub Keepalive Worker\nDetecta cambio catalogVersion -> fetch scope=full (force)"]
    LAN["LanStore :4545 (/lan/sync-cache)\nIncrementa lanVersion + notify_all()\nReconcilia SQLite local_clientes / local_insumos"]
    CMD["Cajas Secundarias & Comanderas PC/Android\nLong-poll /lan/wait-change o Bridge -> Refresco auto"]
  end

  PV --> BUMP
  CAT --> BUMP
  ADM --> BUMP
  BUMP --> VER --> POSAPI --> SHELL --> LAN --> CMD
```

### Decisiones Clave de Arquitectura
1. **Firma Determinística Global sin Migración SQL (`lib/posCatalogCache.ts`):**
   - Se amplía `lib/posCatalogCache.ts` (cero imports `next/*`) con:
     - `bumpPosCatalogVersion(sb)`: invalida en `0ms` la caché en memoria del proceso **y** actualiza `empresa_config.updated_at = new Date().toISOString()` (`WHERE id = 1`, columna ya existente en producción). Así, incluso entre instancias Serverless distintas en Vercel o ante operaciones `DELETE` / tablas sin `updated_at` (`pos_categorias`, `libro_caja_usuarios`, `pos_cargos`), el reloj maestro de catálogo avanza siempre de forma monotónica.
     - `getPosCatalogVersionCached(sb, rpcCatalogVersion?)`: con TTL corto (`2_000ms`, invalidado a `0ms` en mutaciones locales), combina `rpcCatalogVersion` + `empresa_config.updated_at` + conteos/máximos ligeros (`head: true` / `limit(1)`) de `productos_venta`, `pos_categorias`, `pos_producto_grupos`, `pos_producto_grupo_opciones`, `catalogo_insumos`, `libro_caja_usuarios`, `pos_cargos`, `pos_clientes` y `pos_zonas` en un hash `cv1:<16-hex>` determinístico.
   - Cuando no hay cambios, `catalogVersion` es idéntico entre polls, preservando el `ETag` `304 Not Modified` en `GET /api/pos?scope=live`.
2. **Unificación UX de Productos, Categorías, Grupos e Insumos sin duplicar rutas:**
   - `/productos-venta` mantiene su URL canónica pero organiza su contenido con `Tabs` (`components/ui/tabs.tsx`) y barra contextual hacia `/catalogo` (*Insumos de Preparación*) y `/recetas` (*Fichas Técnicas*):
     - **Tab `PRODUCTOS`**: Consume `pos_categorias` reales (resolviendo el 100% de los `217` productos, incluyendo los `56` antes ocultos y permitiendo filtrar activos/inactivos), edición rápida inline de `precio_total` en tabla/tarjeta, selector explícito de tipo (**Plato con receta/cocina** vs **Venta directa / Kardex POS** vinculado a `catalogo_insumos`), selector Impoconsumo `8%` vs `0%` Excluido y switch `requiere_comanda`.
     - **Tab `CATEGORIAS`**: CRUD + orden + `es_inventariable` + `requiere_comanda` + `activa` sobre `pos_categorias` mediante componente compartido `components/admin-pos/PosCategoriasManagerPanel.tsx`.
     - **Tab `GRUPOS`**: Reutiliza la lógica probada de `PosMenuDelDiaAdminModal` extraída en un panel reutilizable (`components/pos/PosGroupsAndMenuManager.tsx`, cero `next/*`) que funciona embebido en la pestaña Web **y** dentro del modal de `/pos` (cero duplicación).
3. **Unificación UX de Usuarios (todos los roles) y Clientes:**
   - En `/admin-pos`, las antiguas pestañas `PERSONAL` y `ACCESOS` se consolidan en **`Usuarios y Roles`** (`components/admin-pos/AdminUsuariosPersonalPanel.tsx`), reutilizado también por `/operarios` para que ambas entradas muestren exactamente la misma interfaz sin código duplicado (buscador, chips por cargo, switch activo, PIN POS opcionalmente separado o unificado con contraseña Web, teléfono/correo opcionales, y matriz RBAC de `pos_cargos`).
   - En `/admin-pos`, la pestaña `CLIENTES` se reemplaza por `components/admin-pos/AdminClientesPanel.tsx` sobre `pos_clientes` + saldos en vivo (`rpc_saldos_creditos_clientes`), buscador por nombre/teléfono/dirección, filtros (`Activos`, `Con Saldo`, `Inactivos`, `Todos`), estado activo para crédito/domicilio y bloqueo `409` con saldo pendiente.

---

## 3. PLAN ATÓMICO DE EJECUCIÓN PARA HELIUM MEDIUM (`WP-CAT-01` A `WP-CAT-04`)

### `WP-CAT-01` — Fuente Única de Verdad y Sincronización Determinística Web ↔ Desktop ↔ `LanStore :4545` ↔ Comanderas
- **Objetivo:** Garantizar que cualquier cambio en productos, precios, categorías, grupos, insumos, usuarios/cargos o clientes desde Web o Desktop invalide cachés, actualice `catalogVersion`/ETag y se propague automáticamente a POS Desktop, `LanStore :4545`, Cajas Secundarias y Comanderas sin reiniciar.
- **Archivos exactos a modificar:**
  1. `lib/posCatalogCache.ts`: Implementar caché tipada para `{ cajasCatalogo, dispositivos }` + `getPosCatalogVersionCached(sb, rpcCatalogVer)` (TTL `2_000ms`), `invalidatePosCatalogCache()` y `bumpPosCatalogVersion(sb)` (actualiza `empresa_config.updated_at = nowIso` `WHERE id = 1` + limpia caché en memoria). **Cero imports `next/*`.**
  2. `app/api/pos/route.ts`:
     - En `GET`: resolver `catalogVersion` siempre mediante `getPosCatalogVersionCached(supabase, catalogVersion)` (cubre tanto ruta RPC como fallback); responder `scope=live`/`delta` con headers `ETag` y `Cache-Control: private, no-cache, must-revalidate`; incluir `categorias` en `scope=full` con `activa`; en `GUARDAR_PRODUCTO_POS`, `ELIMINAR_PRODUCTO_POS`, `AJUSTAR_INVENTARIO_POS` respetar `tarifa_impoconsumo` (`0` vs `8`) y sellar `updated_at`; llamar `await bumpPosCatalogVersion(supabase)` en todas las acciones mutadoras de catálogo/grupos/clientes/insumos (`GUARDAR_PRODUCTO_POS`, `ELIMINAR_PRODUCTO_POS`, `AJUSTAR_INVENTARIO_POS`, `GUARDAR_COMPUESTO_PRODUCTO`, `GUARDAR_SUGERENCIA_MENU_DIA`, `GUARDAR_OPCIONES_MENU_DIA`, `GUARDAR_GRUPO_CONFIGURABLE`, `CONVERTIR_O_REVERTIR_GRUPO`, `CREAR_CLIENTE_POS`, `ACTUALIZAR_CLIENTE_POS`, `ELIMINAR_CLIENTE_POS`, `CREAR_INSUMO_RAPIDO_POS`).
  3. `app/api/pos/comandero-bridge/route.ts`: Unificar cálculo de `catalogVersion` usando `getPosCatalogVersionCached(supabase)` e incluir `categorias` (`pos_categorias` activas) en respuestas `!lite` para que Comanderas Cloud detecten al instante cambios en meseros, PINs, categorías, precios y grupos.
  4. `app/api/productos-venta/route.ts`, `app/api/catalogo/route.ts`, `app/api/recetas/route.ts`, `app/api/operarios/route.ts`, `app/api/empresa/route.ts`, `app/api/admin-pos/{categorias,clientes,cargos,zonas-mesas,cajas,dispositivos}/route.ts`: Invocar `await bumpPosCatalogVersion(supabase)` en cada `POST`/`PUT`/`DELETE` exitoso; en `app/api/catalogo/route.ts` exportar y llamar `invalidateCatalogCache()` también desde `CREAR_INSUMO_RAPIDO_POS` y cambiar `Cache-Control` de `GET /api/catalogo` a `private, no-store` para eliminar ventanas `s-maxage=30` obsoletas.
  5. `components/pos/PosAppShell.tsx`:
     - Corregir el bug de `lastCatalogVersionRef` (`líneas 855-871`): actualizar `lastCatalogVersionRef.current = incomingCatalogVer` **únicamente** cuando el payload recibido ya contiene `Array.isArray(data.productos)` (`scope === 'full'` o `'lan'`); si en `scope === 'live'` llega `incomingCatalogVer !== lastCatalogVersionRef.current`, disparar `void fetchPosStateRef.current?.('full', { force: true })` (con guard single-flight `catalogRefreshInFlightRef` para no duplicar requests, reintentando en el siguiente ciclo si estaba bloqueado por outbox o error transitorio).
     - Al aplicar `data.operarios` en `scope === 'full'`, sincronizar/depurar `OFFLINE_USERS_KEY` (`eliana_offline_users_v1`) eliminando usuarios desactivados para que `authenticateOffline` y `verifyAdminSettingsAccess` no acepten credenciales revocadas.
  6. `pos-desktop/main.tsx`: En `pollPrincipalKeepalive` (`líneas 285-344`, cuando Caja Principal está en Hub o Standby), rastrear `keepaliveCatalogVersionRef`; cuando `data.catalogVersion` cambie, ejecutar en background `GET /api/pos?...&scope=full` y empujar el snapshot completo a `lanSyncSnapshot('127.0.0.1:4545', fullData)` para despertar `lanVersion` en Comanderas y Cajas Secundarias inmediatamente.
- **Pruebas requeridas (`tests/posCatalogSyncEngine.test.ts`):** Verificar determinismo de `catalogVersion` (estable sin cambios → preserva `304`; cambia ante mutación de producto, categoría, grupo, usuario, cliente o insumo), y máquina de estados de reintento cuando `scope=live` detecta nueva versión antes de completar `scope=full`.

---

### `WP-CAT-02` — Catálogo Unificado Web: Productos de Venta (Fin de Listas Quemadas + Edición Rápida), Categorías POS, Grupos/Opciones e Insumos
- **Objetivo:** Eliminar 100% las listas quemadas en `/productos-venta`, recuperar los 56 productos ocultos bajo las categorías reales de `pos_categorias`, habilitar edición rápida de precios y gestión completa en Web de Categorías y Grupos/Menú del Día, y conectar claramente con Insumos (`/catalogo`) y Recetas (`/recetas`).
- **Archivos exactos a crear / modificar:**
  1. `app/api/productos-venta/route.ts`:
     - Autorizar mutaciones (`POST`/`PUT`/`DELETE`) para `ADMIN` / `GESTOR` (`cookie` o `Bearer` token Desktop).
     - En `GET`: filtrar `activo = true` por defecto y soportar `?include_inactive=1` para administración completa; devolver también `grupos_count` ligero o flags POS (`requiere_comanda`, `controla_inventario`, `insumo_id`, `es_compuesto`, `es_grupo_menu_dia`, `modo_precio`, `paso_menu_dia`, `precio_editable_pos`).
     - Corregir bug `0 || 8.0`: respetar `tarifa_impoconsumo === 0` (`0%` excluido) vs `8%` usando cálculo entero exacto (`calcularDiscriminacionImpoconsumo` / `Math.round(total / (1 + tarifa / 100))`).
     - En `DELETE`: aplicar **soft-delete seguro** (`activo: false, updated_at: nowIso`) cuando el producto tenga referencias en `pos_orden_items`, `recetas_detalle` o `pos_producto_grupo_opciones` (o `?hard=1` solo si tiene `0` referencias), devolviendo `{ success: true, softDeleted: boolean }`.
  2. `app/api/admin-pos/categorias/route.ts`:
     - Soportar auth `cookie` + `Bearer` para `ADMIN` y `GESTOR` (`acceso_admin_total`).
     - Soportar campos completos de `pos_categorias`: `nombre`, `es_inventariable`, `requiere_comanda`, `orden`, `activa`.
     - En `PUT`: al renombrar o cambiar `es_inventariable`/`requiere_comanda`, propagar en cascada a `productos_venta` **actualizando `updated_at = nowIso`** y llamando `bumpPosCatalogVersion`.
     - En `DELETE`: si existen `productos_venta` usando esa categoría, bloquear borrado huérfano (`409` con conteo y opción de desactivar `activa = false` o reasignar categoría destino).
  3. `components/admin-pos/PosCategoriasManagerPanel.tsx` *(nuevo, cero `next/*`)*: Tabla ágil para crear, renombrar, reordenar (`↑`/`↓`), alternar `Controla Stock (F4)`, `Imprime Comanda Cocina` y `Activa`, mostrando cuántos productos pertenecen a cada categoría.
  4. `components/pos/PosGroupsAndMenuManager.tsx` *(nuevo, cero `next/*`)* + `components/pos/PosMenuDelDiaAdminModal.tsx`: Extraer el cuerpo de gestión de grupos de 3 niveles y Menú del Día de `PosMenuDelDiaAdminModal.tsx` a `PosGroupsAndMenuManager.tsx` para renderizarlo tanto dentro del modal POS (`PosMenuDelDiaAdminModal` queda como wrapper fino de `<PosGroupsAndMenuManager />`) como directamente en la pestaña Web de `/productos-venta`.
  5. `app/productos-venta/page.tsx` y `app/catalogo/page.tsx`:
     - En `app/productos-venta/page.tsx`: eliminar `CATEGORIAS_PRODUCTOS`, `SUBCATEGORIAS_PLATOS`, `CATEGORY_LABELS` y `SUBCATEGORY_LABELS`. Implementar barra superior de navegación contigua (*Catálogo Carta POS* · *Maestro de Insumos (`/catalogo`)* · *Fichas y Recetas (`/recetas`)*) y `Tabs` (`Productos de Venta`, `Categorías POS`, `Grupos y Menú del Día`) con scroll controlado.
     - En Tab `Productos de Venta`: chips dinámicos desde `pos_categorias` + chip automático para cualquier categoría legada no registrada (suma exacta = `100%` del catálogo), toggle `Ver inactivos`, **edición rápida inline de precio** (`Enter`/botón guardar fila sin abrir modal), y modal claro con tipo de producto: **1) Plato preparado (Cocina / Receta)** vs **2) Producto de venta directa (Bebida / Empacado / Desechable con vínculo opcional a `catalogo_insumos` Kardex POS)**, selector `Impoconsumo 8%` vs `Excluido 0%` y switch `Requiere comanda`.
     - En `app/catalogo/page.tsx`: agregar la misma barra contigua superior para saltar en 1 clic entre *Insumos de Preparación* y *Productos para la Venta*, mostrando badge claro en cada insumo vinculado a un producto POS (`KARDEX_POS`).
- **Pruebas requeridas (`tests/unifiedCatalogProductsAndCategories.test.ts`):** Verificar agrupación dinámica sin pérdidas (`217` productos = suma exacta de pestañas incluyendo categorías fuera de las 4 antiguas), cálculo `tarifa_impoconsumo = 0` vs `8` (sin bug `0 || 8.0`) y soft-delete seguro.

---

### `WP-CAT-03` — Gestión Unificada y Sencilla de Usuarios (Todos los Roles) y Clientes en Web + Sync POS/`:4545`
- **Objetivo:** Consolidar la administración de todo el personal (Admin, Gestor, Bodega, Cajero, Mesero, Domiciliario, Cocina) y de Clientes POS en paneles claros, rápidos y sin duplicación, con propagación inmediata a Web, Escritorio y `:4545`.
- **Archivos exactos a crear / modificar:**
  1. `app/api/operarios/route.ts`:
     - Permitir en `POST`/`PUT` tanto **clave unificada** (`password_pin` → llena `password_sistema`, `password_pin` y `pos_pin`) como **PIN POS diferenciado opcional** (`pos_pin` numérico ≥ 4 dígitos independiente de `password_sistema` si se envía explícitamente), manteniendo `telefono` y `correo` opcionales; exponer booleano `has_pos_pin` y `caja_predeterminada`; llamar `await bumpPosCatalogVersion(supabase)`.
  2. `app/api/admin-pos/clientes/route.ts`:
     - Aceptar autenticación `cookie` o `Bearer` token Desktop para roles `ADMIN` y `GESTOR` (`acceso_admin_total`), igual que `/api/operarios`.
     - En `GET`: enriquecer cada cliente de `pos_clientes` con su `saldo_cartera` actual cruzando `rpc_saldos_creditos_clientes` (reutilizando la misma regla determinística por `cliente_id` → `telefono_normalizado` → `nombre`), permitiendo filtrar por búsqueda/estado.
     - En `POST`/`PUT`/`DELETE`: preservar validación `validatePosClienteInput`, unicidad `telefono_normalizado`, bloqueo `409 PENDING_CREDIT_BALANCE` si `saldo > 0`, y llamar `await bumpPosCatalogVersion(supabase)`.
  3. `components/admin-pos/AdminUsuariosPersonalPanel.tsx` *(nuevo, cero `next/*`)*:
     - Unifica en un solo módulo limpio el **Directorio de Usuarios** (buscador instantáneo por nombre/`@usuario`/teléfono, chips por Cargo y filtro `Activos`/`Inactivos`/`Todos`, creación/edición rápida en 1 paso con Cargo, Estado Activo, Clave de acceso + PIN POS opcional, teléfono/correo opcionales) y la **Matriz de Cargos y Permisos RBAC** (integrando o componiendo `AdminCargosAccesosTab` sin duplicar la segunda tabla de usuarios).
  4. `components/admin-pos/AdminClientesPanel.tsx` *(nuevo, cero `next/*`)*:
     - Panel completo sobre `pos_clientes` con buscador por nombre, teléfono, dirección o barrio; chips de filtro (`Activos`, `Con saldo en cartera`, `Inactivos`, `Todos`); columna `Saldo Cartera` formateada en COP; creación/edición con dirección de domicilio, barrio, notas y switch `Activo (habilitado para domicilios y crédito)`; confirmación inline de 2 clics para desactivar/eliminar bloqueada cuando `saldo_cartera > 0`.
  5. `app/operarios/page.tsx` y `app/admin-pos/page.tsx`:
     - `app/operarios/page.tsx` pasa a renderizar `<AdminUsuariosPersonalPanel />` (cero lógica duplicada, eliminados `required` forzados de teléfono/correo).
     - `app/admin-pos/page.tsx` reemplaza las pestañas separadas `PERSONAL` + `ACCESOS` por la pestaña unificada **`Usuarios y Roles`**, reemplaza `CLIENTES` por `<AdminClientesPanel />` y `CATEGORIAS` por `<PosCategoriasManagerPanel />` (de `WP-CAT-02`).
- **Pruebas requeridas (`tests/unifiedUsersAndClientsAdmin.test.ts`):** Verificar derivación RBAC por cargo, manejo de clave unificada vs `pos_pin` separado, enriquecimiento de `saldo_cartera` y bloqueo de desactivación con saldo pendiente.

---

### `WP-CAT-04` — Retiro de "Torre de Control", Renombre a "Administración POS", 6 Compuertas de Calidad y Cierre Documental
- **Objetivo:** Limpiar la navegación retirando `"Torre de Control"`, renombrar `"Administración POS y Tributaria"` a `"Administración POS"` en toda la UI/headers, verificar las 6 compuertas técnicas obligatorias y actualizar `docs/PROJECT_CONTEXT.md`.
- **Archivos exactos a modificar:**
  1. `app/admin-pos/page.tsx`:
     - Retirar `'MONITOREO'` de `AdminTab`, retirar el botón `{ id: 'MONITOREO', label: 'Torre de Control' }` y el import/render de `PosMonitoringDashboard`.
     - Si la URL trae `?tab=MONITOREO` o `?tab=torre-de-control`, redirigir silenciosamente al tab inicial `'CAJAS'` limpiando la URL; soportar deep-link limpio `?tab=USUARIOS`, `?tab=CLIENTES`, `?tab=CATEGORIAS`, `?tab=DISPOSITIVOS`, `?tab=CAJAS`, `?tab=MESAS`.
     - Actualizar título principal `<h1>` a **`Administración POS`**.
  2. `next.config.mjs`: Agregar redirecciones seguras `/torre-de-control` → `/admin-pos` y `/monitoreo` → `/admin-pos` (`permanent: false`) para evitar `404` ante enlaces/favoritos antiguos.
  3. `components/layout/Sidebar.tsx:94` y `components/layout/TopHeader.tsx:33`: Cambiar `'Administración POS y Tributaria'` por **`'Administración POS'`**; agregar acceso directo claro a Usuarios/Clientes o mantener flujo limpio hacia `/admin-pos`.
  4. `config/pos-release-manifest.json:222-235`: Actualizar `subtitle` y `description` de `ADMIN_POS` quitando `"y monitoreo"` → `"Cajas, impresoras, usuarios, zonas, mesas y clientes"`.
  5. `docs/PROJECT_CONTEXT.md`: Actualizar mapa vivo reflejando `WP-CAT-01..04` manteniendo el archivo estrictamente **`< 350` líneas**.
- **6 Compuertas Obligatorias de Verificación en `WP-CAT-04`:**
  1. **Aislamiento Vite/Tauri (`0` imports `next/*`):** Verificar `0` ocurrencias de `from 'next/` en `lib/*`, `hooks/pos/*`, `components/pos/*`, `components/comandero/*` y `components/admin-pos/*`.
  2. **TypeScript estricto:** `npx tsc --noEmit` en `0` errores.
  3. **Vitest en `tests/` (prohibido `__tests__/`):** `npm run test:unit` pasando al 100% incluyendo las nuevas suites en `tests/`.
  4. **Pruebas Rust (`LanStore :4545` / SQLite):** `cargo test --manifest-path src-tauri/Cargo.toml` en verde.
  5. **Build Web Next.js:** `npm run build` exitoso.
  6. **Builds Desktop + Comandero + Cargo Check:** `npm run pos:build:ui`, `npm run comandero:build:ui` y `cargo check --manifest-path src-tauri/Cargo.toml` exitosos.

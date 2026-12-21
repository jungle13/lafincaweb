# PROJECT_CONTEXT — ELIANA POS / La Finca (Mapa Vivo)

> **Última actualización:** 2026-12-21 (Fase 3 `WP-F3-01..09` + Fase 4 `WP-F4-01..08` + Resiliencia `WP-RES-01..04` + Sync/Desktop `WP-SYNC-01..03`)
> **Propósito:** Índice canónico de arquitectura, rutas, esquema SQL y reglas de negocio vigentes en el repositorio para evitar escaneos globales y retrabajos.

---

## 1. Stack Tecnológico y Versiones Vigentes

- **Framework Web y API:** Next.js `14.2.15` (App Router en `app/`), React `18.3.1`, TypeScript `5.6.3` (`strict: true`, alias `@/*` → `./*` en la raíz del repositorio).
- **UI, Estilos y Gráficas:** Tailwind CSS `3.4.14`, primitivas UI modulares estilo Shadcn en `components/ui/` (`tabs.tsx`, `Modal.tsx`, `CurrencyInput.tsx`, `EditorialPrimitives.tsx`, `ElianaModalScope.tsx`), `lucide-react` `^0.453.0`, `clsx` `^2.1.1`, `tailwind-merge` `^2.5.4`, `recharts` `^2.13.0`.
- **Base de Datos y Backend:** Supabase / PostgreSQL (`@supabase/supabase-js` `^2.45.6`), RLS bloqueado a clientes públicos, lógica transaccional ACID mediante RPCs PL/pgSQL (`SECURITY DEFINER`).
- **Desktop Nativo (Windows):** Tauri `2.0` (`la-finca-pos` `v2.3.1`, `tauri-plugin-updater` `2`), Rust `edition 2021` (`rustc 1.100.0`), `rusqlite` `0.32` (SQLite embebido en modo WAL), `serialport` `4` (básculas `COMx`), `reqwest` `0.13`, `winspool_native` + TCP `:9100`, empaquetado UI con Vite (`vite.desktop.config.ts`).
- **App Móvil (Comandero Android):** Capacitor `^9.0.0` (`@capacitor/core`, `@capacitor/android`, `@capacitor/app`, `@capacitor/haptics`, `@capacitor/status-bar`, CLI `^8.6.3`), compilado con Vite (`vite.comandero.config.ts` → `dist-comandero/` → `android/`).
- **Runtime, IA y Exportación:** Node.js `v22.17.0` + npm `10.9.2` (scripts npm; Bun no instalado), `@google/generative-ai` `^0.24.1`, `groq-sdk` `^1.6.0`, `jspdf` `^4.2.1`, `jspdf-autotable` `^5.0.8`, `xlsx` `^0.18.5`.
- **Testing:** Vitest `^2.1.9` (`npm run test:unit`, suites en `tests/` incluyendo `servicioVoluntarioPropina.test.ts`), Playwright `^1.65.1` (`npm run test:e2e`, 9 specs en `e2e/`), pruebas Rust (`cargo test --manifest-path src-tauri/Cargo.toml`).

---

## 2. Mapa de Carpetas y Archivos Clave

> **Nota de rutas:** `tsconfig.json` resuelve `@/*` desde la raíz `./*` (`app/`, `components/`, `lib/`, `services/`, `types/`). Existe `src/services/` como espejo legacy; los módulos activos importan desde `@/services/*` y `@/lib/*`.

### 2.1 F1 Venta, Salones, Menú Compuesto y Cobro (`F12`)
- **Rutas y API:** `app/pos/page.tsx`, `app/api/pos/route.ts` (dispatcher central de acciones POS: `ACTUALIZAR_ITEM_GRUPO_ORDEN`, `ACTUALIZAR_NOTA_ORDEN`, `ACTUALIZAR_DATOS_DOMICILIO`, `DESPACHAR_DOMICILIO_CONTRAENTREGA`), `app/api/pos/cajas/route.ts`, `app/api/pos/distancia-domicilio/route.ts`.
- **Componentes UI:** `components/pos/PosAppShell.tsx` (catálogo en columnas de 3 niveles con pestañas `TODAS` / `MENÚ DEL DÍA` / `GRUPOS`), `components/pos/PosCheckoutModal.tsx` (modos `VENTA_ORDEN` y `ABONO_CARTERA`), `components/pos/PosCreditsPortfolioView.tsx` (módulo `CARTERA` 2 columnas), `components/pos/PosMenuDelDiaInline.tsx`, `components/pos/PosMenuDelDiaAdminModal.tsx`, `components/pos/PosCompoundConfigModal.tsx`, `components/pos/PosCompoundWizardModal.tsx`, `components/pos/PosPrincipioSelectorModal.tsx`, `components/pos/PosAssignClientModal.tsx`, `components/pos/PosTableTransferModal.tsx`, `components/pos/PosTableManualStateModal.tsx`, `components/pos/PosCancelCommandedItemModal.tsx`, `components/pos/PosReturnsModal.tsx`, `components/pos/PosCreditsModal.tsx`, `components/pos/PosSupervisorPinModal.tsx`, `components/pos/types.ts`.
- **Motores y Helpers:** `lib/posApiClient.ts`, `lib/posOptimisticEngine.ts`, `lib/posGroupComposerEngine.ts` (motor de composición de grupos, atajos `NxM`, precios y actualización de ítems pendientes), `lib/posConfig.ts`, `lib/menuDelDiaClassifier.ts`, `lib/posContiguousTables.ts`, `lib/elianaKeyboardNavEngine.ts`, `lib/posUiScaleEngine.ts`.

### 2.2 Comanderas, Puente Cloud/LAN y KDS Cocina
- **Rutas y API:** `app/comandero/page.tsx`, `app/cocina/page.tsx`, `app/api/pos/comandero-bridge/route.ts`, `app/api/pos/kds/route.ts`, `app/api/pos/mis-movimientos/route.ts`.
- **Componentes UI:** `components/comandero/ComanderoMobileApp.tsx`, `components/comandero/ComanderoTablesScreen.tsx`, `components/comandero/ComanderoOrderScreen.tsx`, `components/comandero/ComanderoPinScreen.tsx`, `components/comandero/ComanderoLanSetupScreen.tsx`, `components/comandero/ComanderoMyMovementsModal.tsx`, `components/cocina/KitchenKanbanBoard.tsx`.
- **Cliente y Seguridad:** `lib/comanderoLanClient.ts` (transporte híbrido LAN `:4545` + fallback nube + long-polling), `lib/comanderoBridgeSecurity.ts`, `lib/posMultiTerminal.ts`.

### 2.3 App Móvil Android (APK) y Lanzador Desktop
- **APK Comandero:** `comandero-apk/main.tsx`, `comandero-apk/index.html`, `vite.comandero.config.ts`, `capacitor.config.ts`, proyecto nativo en `android/`.
- **Shell Desktop POS:** `pos-desktop/main.tsx`, `pos-desktop/index.html`, `vite.desktop.config.ts`, `components/pos/ElianaDesktopHub.tsx`, `components/desktop/DesktopCloseGuard.tsx`, `lib/posUpdater.ts`, `config/pos-release-manifest.json`.

### 2.4 Libro de Caja, Tesorería, Compras y Egresos (CxP)
- **Libro de Caja / Cajero:** `app/libros-apoyo/page.tsx`, `app/libros-apoyo/cajero/page.tsx`, `app/libros-apoyo/acceso/page.tsx`, `app/api/libros-apoyo/route.ts`, `app/api/libros-apoyo/auditoria-dia/route.ts`, `components/libros-apoyo/LibrosApoyoContent.tsx`, `components/libros-apoyo/LibroCajaAuditoriaView.tsx`, `components/pos/PosCashFlowModal.tsx` (`F7` entradas / `F8` salidas), `services/libroCajaService.ts`, `lib/exportCajaMenorPdf.ts`.
- **Compras, Egresos y Contabilidad:** `app/compras/page.tsx`, `app/compras/nueva/page.tsx`, `app/compras/egresos/nuevo/page.tsx`, `app/api/compras/route.ts`, `app/api/egresos/route.ts`, `app/api/egresos/lote/route.ts`, `app/api/contabilidad/categorias/route.ts`, `components/compras/*`, `components/contabilidad/*`, `services/comprasService.ts`, `lib/aiInvoiceBatchEngine.ts`.

### 2.5 Cierres X / Z, Torre de Control y Admin POS
- **Cierres y Turnos:** `components/pos/PosCashCutView.tsx` (modos `CAJERO_X` / `DIA_Z`, consolidado multicaja, abonos multimétodo y alertas `PENDIENTE_REVISION_ADMIN`), `components/pos/PosShiftGateModal.tsx`, `components/pos/PosSalesHistoryView.tsx` (`F5`, hover de alto contraste `eliana-sales-ticket-row`), `components/pos/PosSalesPrintBuilderModal.tsx` (constructor 2 columnas con vista previa térmica en vivo `32ch`/`42ch`), `components/pos/PosManualDrawerModal.tsx`.
- **Reportes Térmicos Puros:** `lib/posSalesReportEngine.ts` (cero imports React/Next; modos `POR_CAJA`, `POR_INSUMO` consolidado con `*` ponderado, `POR_CANAL` y `POR_METODO_PAGO` con blindaje `PAGO MIXTO`, switch `CON_IMPOCONSUMO` / `SIN_IMPOCONSUMO_BASE` invariante al peso y pie obligatorio con abonos de cartera, impuestos y `TOTAL GENERAL`).
- **Administración POS:** `app/admin-pos/page.tsx`, `app/api/admin-pos/{cajas,cargos,categorias,clientes,dispositivos,monitoreo,zonas-mesas}/route.ts`, `components/pos/PosMonitoringDashboard.tsx`, `components/admin-pos/AdminCargosAccesosTab.tsx`, `components/admin-pos/AdminDispositivosCocinaTab.tsx`.

### 2.6 Inventario, Kardex, Costeo Diario, Recetas y CRM
- **Inventario y Catálogo:** `app/kardex/page.tsx`, `app/api/kardex/route.ts`, `services/kardexService.ts`, `app/inventario-consolidado/page.tsx`, `app/catalogo/page.tsx`, `app/productos-venta/page.tsx`, `components/pos/PosInventoryModule.tsx` (`F4`), `components/pos/PosProductsModule.tsx` (`F3`), `lib/inventoryConversionEngine.ts`, `lib/categoryHierarchyEngine.ts`.
- **Costeo y Recetas:** `app/costeo-diario/page.tsx`, `app/costeo-diario/pos/page.tsx`, `app/api/costeo-diario/route.ts`, `app/recetas/page.tsx`, `app/auditoria-cocina/page.tsx`, `lib/costeoOptimisticEngine.ts`, `lib/costeoPosKeyboardEngine.ts`.
- **CRM, Ventas e Informes:** `app/crm/page.tsx`, `app/api/crm/route.ts`, `components/pos/PosCrmOrdersModule.tsx`, `app/ventas/page.tsx`, `services/ventasService.ts`, `app/informes/page.tsx`, `components/informes/ReportsStudioView.tsx`.

### 2.7 Puente Local, Impresión ESC/POS y Hardware (Tauri 2.0 / Rust)
- **Backend Rust:** `src-tauri/src/main.rs` (servidor HTTP LAN en puerto `:4545`, identidad persistida en `lan_node_config.json`, `LanStore` en RAM + disco con deduplicación `/lan/print`, cuarentena cero-pérdida `GET /lan/pending/quarantine` + `POST /lan/pending/quarantine` + `POST /lan/pending/retry-quarantine`, long-polling por `lanVersion`, proxy HTTP nativo, lectura serial `read_scale_weight`, bloqueo de cierre con `OpenShiftState`, auto-updater), `src-tauri/src/winspool_native.rs` (enrutador dual TCP raw `:9100` y Windows Spooler `usb:`/`win:`/`spool:` con codificación `CP850` y pulso RJ11 multipin), `src-tauri/src/local_db.rs` (SQLite `LocalPosDb`: `kv_snapshot`, `local_ordenes`, `local_sesiones_caja`, `local_movimientos_caja`, `sync_outbox` con `status = 'QUARANTINE'`, `local_counters` para secuencias monótonas `OFF-...`/`RC-OFF-...`, exportación de backups `.db`/`.csv`).
- **Puente Frontend:** `lib/posHardwareBridge.ts` (incluye `lanQuarantinePendingOp`, `lanGetQuarantinedOps`, `lanRetryQuarantinedOps`), `lib/posPeripheralManager.ts`, `lib/thermal58Layout.ts`, `lib/terminalIdentity.ts`.

---

## 3. Esquema de Base de Datos (Supabase PostgreSQL)

### 3.1 Tablas Principales y Relaciones Clave
- **Configuración, Terminales y Usuarios:**
  - `empresa_config` (`id=1`, `nombre_comercial`, `razon_social`, `nit`, `giro_negocio`, `lema_fiscal`, `habilitar_menu_compuesto`, `opciones_principio_menu` JSONB).
  - `pos_cajas` (`id`, `nombre`, `es_principal`, `tipo_terminal` [`CAJA_FACTURACION`/`COMANDERO_SALON`], `device_id`, `device_token_hash`, `allow_cloud_mobile`, `ip_local`, `impresora_recibos_id`, `impresora_comandas_id`).
  - `pos_dispositivos` (`id`, `nombre`, `tipo`, `conexion_destino`, `ancho_papel`, `estaciones` JSONB).
  - `pos_cargos` (`id`, `nombre`, flags booleanos RBAC: `acceso_admin_total`, `acceso_pos_caja`, `acceso_comandas`, `acceso_libro_caja`, `acceso_costeo`, `acceso_ingreso_rapido`, `es_domiciliario`, `aplica_consumo_personal`).
  - `libro_caja_usuarios` / `usuarios` (`id`, `username`, `nombre_cajero`, `rol`, `cargo_id` → `pos_cargos.id`, `pos_pin`, `password_pin`, `activo`).
- **Operación POS y Comandas:**
  - `pos_zonas` (`id`, `nombre`, `orden`) 1:N con `pos_mesas` (`id`, `numero`, `zona_id`, `estado` [`LIBRE`/`OCUPADA`/`PRECUENTA`/estados manuales], `orden_activa_id` → `pos_ordenes.id`, `mesero_actual`, `precuenta_impresa_count`).
  - `pos_categorias` (`id`, `nombre`, `requiere_comanda`) y `productos_venta` (`id`, `codigo`, `nombre`, `categoria`, `precio_total`, `precio_neto`, `tarifa_impoconsumo`, `tarifa_iva`, `requiere_comanda`, `controla_inventario`, `existencia`, `paso_menu_dia` [`PROTEINA`/`PRINCIPIO`/`SOPA`], `es_compuesto`).
  - `pos_producto_grupos` y `pos_producto_grupo_opciones` (modificadores y componentes de platos compuestos).
  - `pos_ordenes` (`id`, `consecutivo` vía `pos_ordenes_consecutivo_seq`, `fecha`, `periodo_id`, `caja_id` → `pos_cajas.id`, `sesion_caja_id` → `libro_caja_sesiones.id`, `comandera_origen_id`, `comandera_origen_nombre`, `creado_por_usuario`, `canal_venta` [`SALON_MESA`/`MOSTRADOR_LLEVAR`/`DOMICILIO`], `estado_domicilio` [`EN_DOMICILIO_POR_COBRAR` en contraentrega], `mesa_numero`, `estado` [`ABIERTA`/`PRECUENTA`/`FACTURADA`/`ANULADA`/`DEVUELTA`], `subtotal_bruto`, `descuento`, `impoconsumo`, `propina`, `costo_domicilio`, `gran_total`, `metodo_pago`, `pago_efectivo`, `pago_datafono`, `pago_transferencia`, `pago_credito`).
  - `pos_orden_items` (`id`, `orden_id` → `pos_ordenes.id`, `producto_id` → `productos_venta.id`, `estacion_comanda` [`COCINA_PARRILLA`/`BEBIDAS_BAR`/`POSTRES_ENTRADAS`], `cantidad`, `precio_unitario`, `subtotal`, `tarifa_impuesto`, `impuesto_valor`, `estado_comanda` [`PENDIENTE`/`COMANDADO`/`ENTREGADO`/`ANULADO`], `notas_comanda`).
  - `pos_orden_pagos` (`id`, `orden_id` → `pos_ordenes.id`, `sesion_caja_id`, `caja_id`, `numero_pago`, `metodo_pago`, `monto_aplicado` CHECK > 0, `monto_recibido`, `cambio_devuelto`, `propina_monto`, `items_pagados` JSONB).
  - `pos_cola_impresion` (`id`, `orden_id`, `fecha`, `estacion`, `tipo_ticket`, `contenido`, `estado` [`PENDIENTE`/`IMPRESO`/`ERROR`]).
- **Tesorería, Arqueos y Auditoría:**
  - `libro_caja_sesiones` (`id`, `fecha`, `caja_id`, `caja_nombre`, `cajero_nombre`, `numero_turno`, `efectivo_inicial`, `efectivo_cierre`, `valor_datafonos`, `valor_otros_medios`, `venta_pos`, `total_salidas`, `diferencia_cuadre`, `estado` [`ABIERTA`/`CERRADA_PARCIAL`/`CERRADA_TOTAL`], `tipo_cierre` [`PARCIAL`/`TOTAL`]).
  - `libro_caja_registros` (`id`, `fecha`, `periodo_id`, `tipo_libro`, `sesion_id` → `libro_caja_sesiones.id`, `caja_id`, `clasificacion`, `categoria`, `concepto`, `valor_pagado`, `soporte_factura`, `insumo_id`).
  - `libro_caja_diario` y `auditoria_cierres_caja` (consolidación diaria y auditoría de caja menor).
  - `pos_creditos_movimientos` (cargos/abonos de fiados por `sesion_caja_id`), `pos_devoluciones` (reembolsos por ítem o ticket), `pos_auditoria_eventos` (bitácora antifraude **inmutable**).
- **Inventario, Costeo, Compras, Contabilidad y CRM:**
  - `categorias_principales` 1:N `subcategorias` 1:N `catalogo_insumos`; `stock_actual`, `kardex_movimientos`, `pos_inventario_movimientos`, `movimientos_inventario`.
  - `platos`, `recetas_detalle`, `costeo_diario`, `hoja_diaria_costeo`, `conteos_fisicos`, `conteos_fisicos_detalle`, `registros_costeo_cocina`.
  - `proveedores`, `compras`, `compras_detalle`, `comprobantes_egreso`, `comprobante_egreso_facturas`, `contabilidad_categorias`, `puc_cuentas_4d`, vista `vw_asientos_contables_puc4d`.
  - `crm_clientes`, `pos_clientes`, `crm_pedidos`, `crm_pedido_items`, `crm_bitacora_seguimiento`; `ventas_diarias`, `ventas_detalle`, `periodos`, `pos_plantillas_informes`, `notificaciones_sistema`, `telegram_*`.

### 3.2 RPCs, Funciones y Triggers SQL Existentes
- **Lectura y Operación POS:** `rpc_pos_snapshot_delta(p_fecha, p_since)` (hidratación delta en 1 roundtrip), `rpc_abrir_o_agregar_orden`, `rpc_facturar_orden`, `rpc_pos_enviar_comanda`, `rpc_reclamar_impresiones_pendientes`, `rpc_pos_cambiar_canal_o_mesa`, `rpc_pos_cambiar_estado_manual_mesa`, `rpc_pos_unir_mesas`, `rpc_devolver_item_o_ticket`, `rpc_tomar_pedido_crm_en_caja`, `rpc_upsert_cliente_domicilio`.
- **Caja, Créditos y Consecutivos:** `rpc_calcular_cierre_caja`, `rpc_saldos_creditos_clientes`, `rpc_siguiente_recibo_caja`, `rpc_siguiente_apertura_cajon`, `round_cop_50`.
- **Inventario y Contabilidad:** `rpc_registrar_movimiento_kardex`, `rpc_sync_costeo_diario`, `rpc_registrar_comprobante_egreso`, `rpc_anular_comprobante_egreso`, `rpc_siguiente_consecutivo_causacion`, `rpc_siguiente_consecutivo_egreso`.
- **Triggers Críticos:** `fn_bloquear_modificacion_auditoria` (bloquea `UPDATE`/`DELETE` en `pos_auditoria_eventos`), `trg_mirror_pos_venta_to_kardex`, `trg_sync_catalogo_insumos_fields`, `fn_recalcular_estado_pago_compra`.

---

## 4. Reglas de Negocio Críticas

### 4.1 Impuestos (Impoconsumo Incluido/Excluido y Tributaria Compras)
- **Ventas POS (`lib/impoconsumoCalculator.ts` + `rpc_facturar_orden`):** Los precios de carta incluyen **Impoconsumo del 8%** (`base = ROUND(neto / 1.08)`, `impuesto = neto - base`). Ítems con `tarifa_impoconsumo = 0` quedan excluidos (`0%`, Art. 512-9 E.T.).
- **Domicilio, Descuentos y Servicio Voluntario (Propina):** El `costo_domicilio` propio integra la base gravada del `8%` (flujo contraentrega vía `DESPACHAR_DOMICILIO_CONTRAENTREGA` / `EN_DOMICILIO_POR_COBRAR`). Los descuentos se prorratean proporcionalmente entre subtotales gravados (`8%`) y excluidos (`0%`). El Servicio Voluntario (`habilitaPropinas: true`, `10%` sugerido en `PRECUENTA`/`PREFACTURA` de `SALON_MESA`, `0%` impoconsumo) se calcula sobre consumo sin domicilio con redondeo a `$50 COP`, se desglosa en arqueo por mesero y efectivo vs electrónico (`PosCashCutView.tsx`), y nunca entra a la base gravable ni a `ventas_diarias`.
- **Compras y Causación (`lib/colombianTaxEngine.ts`):** Perfil por defecto `RESPONSABLE_INC` trata el IVA en compras como mayor valor del costo (`iva_compras_mayor_valor_costo = true`), calcula DV NIT (Módulo 11), distingue `FACTURA_ELECTRONICA` vs `DOCUMENTO_SOPORTE` (proveedores no responsables de IVA) y asigna cuentas PUC de 4 dígitos + retenciones (Retefuente/ReteICA según UVT).

### 4.2 Flujo de Comandas, KDS y Trazabilidad de Comanderas
- **Filtro `requiere_comanda`:** Solo generan comanda ítems en estado `PENDIENTE` cuyo producto/categoría tenga `requiere_comanda = true` (`BEBIDAS`, `DESECHABLES` e `INSUMOS` vienen en `false`).
- **Enrutamiento y Cola:** `ENVIAR_COMANDA` clasifica ítems en `COCINA_PARRILLA`, `BEBIDAS_BAR` o `POSTRES_ENTRADAS`, cambia estado a `COMANDADO` y encola en `pos_cola_impresion` (reclamado atómicamente vía `rpc_reclamar_impresiones_pendientes` para evitar doble impresión entre terminales).
- **Origen Inmutable y Antifraude:** Toda orden abierta desde comandera sella `comandera_origen_id`, `comandera_origen_nombre` y `creado_por_usuario`, preservándolos aunque facture otra caja. Anular un ítem ya `COMANDADO` exige PIN de supervisor validado en backend (`lib/supervisorAuth.ts`), motivo obligatorio, registro de merma en Kardex y evento en `pos_auditoria_eventos`.

### 4.3 Pagos Mixtos, Parciales, Consumo Interno y Redondeo COP
- **Desglose Multimétodo:** `pos_orden_pagos` soporta pagos simples, mixtos y abonos parciales por mesa/persona combinando `EFECTIVO`, `DATAFONO`, `TRANSFERENCIA` y `CREDITO`. Al facturar una orden con abonos previos, `rpc_facturar_orden` preserva el `sesion_caja_id` y `caja_id` original de cada abono parcial.
- **Consumo Interno:** `metodo_pago = 'CONSUMO_INTERNO'` descuenta inventario y graba en `registros_costeo_cocina` y `pos_auditoria_eventos`, pero **no** suma ingresos en caja ni en `ventas_diarias`.
- **Moneda Colombiana:** El efectivo esperado y vueltas aplican redondeo a múltiplos de `\$50 COP` (`round_cop_50` en SQL / `roundToColombianCash50` en TS).

### 4.4 Permisos por Rol (RBAC) y Seguridad de Terminales
- **Autenticación (`middleware.ts` + `lib/authServer.ts`):** Cookies `HttpOnly` firmadas (`la_finca_token`, `la_finca_cajero_token`) y tokens de dispositivo `eliana_dt_*` (SHA-256 en `pos_cajas.device_token_hash`) para comanderas/terminales vinculadas.
- **Matriz RBAC (`lib/rbacPermissions.ts`):**
  - `ADMIN`, `GESTOR` y usuarios `SUPER_ADMIN_USERNAMES` (`admin`, `eliana`, `arturo`, `jackeline`) reciben `FULL_ADMIN_PERMISSIONS`.
  - `BODEGA` accede a POS, comandas, libro de caja, costeo e ingreso rápido (`GET` catálogo/periodos permitido; resto de `/api/*` admin bloqueado con `403`).
  - `OPERATIVO_POS` (cajeros/meseros) se rige por los flags de `pos_cargos`: restringido a `/pos`, `/comandero` o `/libros-apoyo`; bloqueado con `403` en `/admin-pos`, compras, proveedores, recetas, operarios y CRM administrativo.

### 4.5 Cierres de Turno (Cortes X y Z) y Exclusividad de Caja
- **Exclusividad `device_id` y Turno Abierto:** Una caja en `pos_cajas` solo puede estar vinculada a un `device_id` activo (`409` ante colisión hasta liberar en `/admin-pos`). No se puede facturar ni mover efectivo sin sesión `ABIERTA` en `libro_caja_sesiones`; en Desktop, `OpenShiftState` intercepta el cierre accidental de ventana.
- **Corte X (`CIERRE_PARCIAL_TURNO`) vs Corte Z (`CIERRE_TOTAL_CAJA`):** Ejecutados desde `PosCashCutView.tsx` hacia `rpc_calcular_cierre_caja`. El Corte X cierra el turno de relevo (`CERRADA_PARCIAL`); el Corte Z ejecuta el cierre definitivo diario (`CERRADA_TOTAL`).
- **Fórmula Canónica de Arqueo (PostgreSQL):**
  `efectivo_esperado = round_cop_50(MAX(0, efectivo_inicial + ventas_efectivo + abonos_credito_efectivo + entradas_efectivo - salidas_caja_menor - devoluciones_efectivo))`.
  Si `ABS(efectivo_contado - efectivo_esperado) > 2000`, el RPC inserta automáticamente alerta `DESCUADRE_ARQUEO_CIEGO` (`ALTO`, o `CRITICO` si `>= 20000`) en `pos_auditoria_eventos`.

### 4.6 Operación Offline-First LAN (`:4545`) y Reconciliación ACID (`WP-OFF-01..07`)
- **Identidad y Secuencias Persistentes:** `lan_node_config.json` preserva `rolTerminal` (`PRINCIPAL`/`SECUNDARIA`) e `ipCajaPrincipal`; `local_counters` en SQLite genera consecutivos monótonos `OFF-{CAJA}-{AAMMDD}-{SEQ}` y `RC-OFF-{AAMMDD}-{SEQ}` sin reiniciarse tras reboot.
- **Push-Before-Pull y Trazabilidad:** `PosAppShell.tsx` drena la cola local antes de aplicar snapshots de la nube. `SYNC_OUTBOX_BATCH` en `app/api/pos/route.ts` remapea `temp_sesion_id`/`sesion_id` y `orden_id`, preserva fecha contable `D1` al reconectar en `D2`, deduplica `ABRIR_TURNO_CAJA` (UUID v4) y `ENTRADA` F7 (`idempotency_key`), y anexa `[REF-OFFLINE: ...]` de forma idempotente en `pos_ordenes.observaciones`.
- **Freno de Dependencia y Cuarentena Cero-Pérdida:** Si una operación falla en un lote, las dependientes de la misma orden/sesión se omiten (`skippedOps`) sin contar fallo `4xx`. Tras 5 rechazos `4xx` con backoff, la op se mueve a `sync_outbox.status = 'QUARANTINE'` (`/lan/pending/quarantine`) sin perder payload, con banner en UI para reintentar o exportar `.db`/`.csv` y alerta preventiva tras `24h`.

### 4.7 Mejoras Operativas Fase 3 (`WP-F3-01..09`)
- **Desbloqueo Offline y Anulación Rápida (`WP-F3-01`):** `<PosSupervisorPinModal>` reside al final del árbol JSX en `z-[10120]` (sin deadlock contra `mandatoryWaitLabel`); `Caja Principal` conmuta a `LanStore :4545` en fast-path offline sin esperar timeout cloud de `7.5s` ni `fetchPosState` bloqueante.
- **Auto-creación UUID v4 y Domicilios Estrictos (`WP-F3-02`, `WP-F3-03`):** El compositor preserva `activeGroupInstanceId`/`queueInstanceIds` al auto-crear ticket con UUID v4 desde Menú del Día o Grupos de 3 niveles. En Domicilios se exigen `cliente_nombre`, `cliente_telefono` y `cliente_direccion` al crear; *Despacho de Domicilios* muestra solo `ABIERTA`/`PRECUENTA` y el cobro limpia `estado_domicilio` a `ENTREGADO` (online + `LanStore`).
- **Títulos Únicos Colombia y Comanda Compacta (`WP-F3-04`, `WP-F3-05`):** Títulos sin `/` (`COMPROBANTE DE PAGO`, `PRECUENTA`, `ORDEN DE DESPACHO`, `COMANDA COCINA`/`COMANDA BARRA`, `ANULACIÓN DE COMANDA`, `COMPROBANTE DE ABONO CARTERA`), etiqueta `TOTAL A PAGAR:` y textos de propina voluntaria en `32`/`42` cols; comandas sin cabecera fiscal/NIT/precios. *Jugos en Jarra* habilitado vía `UPDATE` SQL idempotente (`requiere_comanda = true`).
- **Política `CAJA_CON_AUDITORIA` (`WP-F3-06`):** En `Caja Principal`, anular comandados exige motivo tipificado obligatorio e impresión automática de `ANULACIÓN DE COMANDA`, registrando `estado_revision = 'PENDIENTE_REVISION_ADMIN'` append-only en `pos_auditoria_eventos` (sin `UPDATE`/`DELETE` ni `403` en `SYNC_OUTBOX_BATCH`); visible en Cortes X y Z. `Comanderas` permanecen bloqueadas y `ESTRICTO_PIN` mantiene PIN obligatorio.
- **Módulo `CARTERA` 2 Columnas y Hover `F5` (`WP-F3-07`, `WP-F3-08`):** Pestaña `CARTERA` (`PosCreditsPortfolioView.tsx`) con clientes a la izquierda y tickets/abonos a la derecha, cobrando abonos con `PosCheckoutModal` (`checkoutMode='ABONO_CARTERA'`, bloqueando `CREDITO` y `CONSUMO_INTERNO`). Los abonos se reflejan por medio (`Efectivo`/`Datáfono`/`Transferencia`) en `LanStore`, `F5` y Cortes X/Z sin inflar `ventas_diarias` ni Impoconsumo. Filas de `F5 Ventas` aplican `eliana-sales-ticket-row` de alto contraste (`LIGHT`/`DARK`).
- **Constructor de Impresión de Ventas (`WP-F3-09`):** `PosSalesPrintBuilderModal.tsx` + `lib/posSalesReportEngine.ts` + helpers `printSalesReportRawText` y `exportThermalReportPdf` en `lib/posHardwareBridge.ts` ofrecen 4 modos, sub-desgloses, switch Impoconsumo invariante, vista previa monoespaciada `0ms` (`58mm`/`80mm`), impresión ESC/POS y exportación PDF rollo térmico 100% offline.

### 4.8 Invariantes Cerrados Fase 4 (`WP-F4-01..08`)
- **Turno Único `ABIERTA` por Caja y Bitácora Monotónica (`WP-F4-01`):** Índice único parcial `idx_libro_caja_sesiones_unica_abierta` en `libro_caja_sesiones` (una sola sesión `ABIERTA` por `caja_id`/nombre) con backfill de `caja_id`; `hora_apertura` siempre en ISO-8601 (fallback `HH:MM` legado en `formatColombiaTime`); `flujoEfectivoDetallado` aislado por `sesionActiva.id` con saldo corrido monotónico (`sanitizeFlujoEfectivoTurno`) y `consolidadoDia` vivo recalculado en `LanStore` y `PosAppShell`.
- **Propina / Servicio Voluntario `0%` por Defecto (`WP-F4-02`):** `DEFAULT_CONFIG_IMPRESION.porcentajePropinaSugerida = 0`; `PosCheckoutModal.tsx` inicializa `propinaValor = 0` por orden y alinea `[0%, 5%, 10%]` con estilo neutro en opciones no seleccionadas (sin resaltar `10%` en azul).
- **5 Subcarpetas en `Impresiones_POS/<YYYY-MM-DD>/` (`WP-F4-03`):** `PrintablePdfCategory` y `inferPdfCategoryFromTitle` en `lib/posHardwareBridge.ts` enrutan hacia `Comprobantes_de_Pago`, `Abonos`, `Cierres_y_Tickets`, `Comandas` y `Precuentas` (validado con `sanitize_fs_segment` en Rust).
- **Clientes Offline-First y Crédito Estricto (`WP-F4-04`..`WP-F4-06`):** Módulo integrado `PosClientsModuleView.tsx` (`Shift+F9`, cero modales paralelos) sobre `pos_clientes`, tabla SQLite `local_clientes` y mutaciones `SYNC_OUTBOX_BATCH` (`CREAR_CLIENTE_POS`/`ACTUALIZAR_CLIENTE_POS`/`ELIMINAR_CLIENTE_POS` con UUID v4, `telefono_normalizado` único y bloqueo `409` con saldo en cartera). En `F12 Cobrar`, `CREDITO` y la pata crédito de `MIXTO` exigen `cliente_id` registrado y `activo = true` en las 3 capas (Combobox UI, `LanStore` y `app/api/pos/route.ts` / `rpc_facturar_orden`).
- **`CARTERA` (`Shift+F5`), Abonos Unificados en `F12` y Corte Simplificado (`WP-F4-07`, `WP-F4-08`):** `PosCreditsPortfolioView.tsx` incorpora filtros (estado, búsqueda unificada, período), resumen de recaudo discriminado y scroll controlado; `checkoutMode="ABONO_CARTERA"` unifica el cobro de abonos sobre el motor principal `F12` archivando `COMPROBANTE DE ABONO CARTERA` en `Abonos/`. `PosCashCutView.tsx` elimina `Ventas por Departamento` y la card DIAN duplicada, consolida 4 KPIs superiores y `ARQUEO MEDIOS ELECTRÓNICOS` (`Ventas`/`Abonos`/`Total Esperado`) con prellenado alineado a `datafonoEsperado`/`transferenciaEsperada`, preservando `PENDIENTE_REVISION_ADMIN`, `EN_DOMICILIO_POR_COBRAR` y bitácora monotónica.

### 4.9 Resiliencia Online/Offline y Paridad `F8` (`WP-RES-01..04`)
- **Catálogos `F8` Offline y SQLite `local_insumos` (`WP-RES-01`, `WP-RES-02`):** `GET /api/pos?scope=full` hidrata `insumos`, `subcategoriasPos`, `categoriasContables`, `conceptosGastoRecientes` y `categoriasGastoRecientes`; `local_db.rs` persiste y reconcilia `local_insumos` + `local_clientes` (`DELETE ... NOT IN`), y `LanStore :4545` preserva las 5 claves ante `scope=live` (filtrándolas solo para comanderas `lite=1`). `PosCashFlowModal.tsx` opera offline en `0ms`, abre cajón e imprime recibos `RC-OFF-...` con `itemsDetalle` antes de refrescar en background, y `CREAR_INSUMO_RAPIDO_POS` usa UUID v4 canónico + `[REF-OFFLINE: RC-OFF-...]` sin ventana heurística de `15s`.
- **KDS Híbrido y Endpoints Seguros (`WP-RES-02`):** KDS enruta por `executePosAction('ACTUALIZAR_ESTADO_COCINA', ...)` en nube y `LanStore`. Eliminados fetches online-only bloqueantes a `/api/admin-pos/clientes` y `/api/catalogo`.
- **Circuit Breaker y Anti-Race Polling (`WP-RES-03`):** `lib/posApiClient.ts` implementa circuit breaker en memoria (`OPEN` `15s` ante `5xx`/HTML/timeout, `HALF_OPEN` con sonda `/api/health` `{ timeoutMs: 2500, bypassCircuit: true }`, nunca abre ante `4xx` de negocio). `mergePosSnapshotPreservingCatalogs` evita que `scope=live` borre catálogos en `localStorage`, y `fetchSeqRef`/`lastMutationAtRef` descartan respuestas obsoletas.
- **Motor Outbox Single-Flight y Bloqueo Transitivo (`WP-RES-04`):** `lib/posOutboxSyncEngine.ts` (puro, sin React/Next) provee `extractOutboxEntityKeys` (`sesion:`, `cliente:`, `insumo:`, `orden:`), `prepareDeterministicOutboxChunk` (FIFO `seq ASC` con bloqueo transitivo anti-cuarentena de hijas/nietas en backoff) y `remapOutboxOperationPayload` (inmutable, incluye `item_id`, `insumo_id` y `items_detalle[].insumo_id`). `SYNC_OUTBOX_BATCH` en `app/api/pos/route.ts` captura `subData?.insumo?.id`; `PosAppShell.tsx` protege la sincronización con `syncPromiseRef` (sin `syncingProgress`/`offlineQueue` en deps), remapea `ordenActivaId`, bloquea Cajas Secundarias con `offlineQueueLength > 0` y solo ejecuta `fetchPosState('full')` cuando ambas colas quedan en `0` sin desmontar modales activos.

### 4.10 Reconexión Sync, Circuit Breaker y Saneamiento Desktop (`WP-SYNC-01..03`)
- **Prueba Manual + Fin de Tormenta `GET` (`WP-SYNC-01`):** `probePosCloudHealthAndResetCircuit` en `lib/posApiClient.ts` ejecuta `/api/health` con `bypassCircuit: true`, cierra el circuito a `CLOSED` al recibir `200 OK` JSON válido y emite `POS_CLOUD_FORCE_SYNC_EVENT`. Eliminado el bucle `GET /api/pos?scope=full` ↔ `/api/pos/cajas` mediante `cajasCatalogoRef` + single-flight en `hooks/pos/usePosShiftAndHardware.ts` y `DesktopCloseGuard.tsx` acotado a `scope=live` solo fuera de `/pos` en ventana `main`.
- **Drenaje Determinístico e Inspector en Vivo (`WP-SYNC-01`, `WP-SYNC-02`):** `syncBidirectionalWithCloud({ forceNow })` garantiza `setSyncingProgress(null)` en `finally`, libera `lanConnected = false` al vaciar colas con salud cloud, y persiste `seq` en SQLite `sync_outbox` (`LanStore` reconcilia `PENDING` huérfanas). `components/pos/PosSyncInspectorDrawer.tsx` + `lib/posSyncDiagnostics.ts` muestran circuito, fase, último error HTTP/red, cola viva y descarte seguro en cuarentena (`POST /lan/pending/discard-quarantine` → `LocalPosDb::discard_quarantined_op`).
- **Erradicación de `0.0.0.0` → `localhost` (`WP-SYNC-03`):** `normalizePosCloudOrigin`, `getPosCloudBaseUrl` y `buildDesktopSuiteSsoUrl` (`lib/posApiClient.ts`), `resolveSafeRedirectOrigin` (`app/api/auth/sso/route.ts`) y `sanitize_outbound_desktop_url` (`src-tauri/src/main.rs`) reescriben hosts `0.0.0.0`/`::`/`[::]` a `localhost` conservando esquema y `:puerto`, bloquean open-redirects (`//`) y evitan navegación relativa a `tauri.localhost` desde `pos-desktop/main.tsx` y `AdminDispositivosCocinaTab.tsx`.

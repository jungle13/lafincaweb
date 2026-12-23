# AUDITORÍA FORENSE Y PLAN ARQUITECTÓNICO — CORTE DE CAJA CIEGO + BOTÓN OJO ADMIN + COMPROBANTE INMUTABLE POST-CIERRE + CIERRE Z GENERAL CONSOLIDADO

> **Proyecto:** ELIANA POS / La Finca  
> **Arquitectura:** Carbon → Ejecución delegada a **Helium Medium** (`WP-CORTE-01` a `WP-CORTE-03`)  
> **Referencia viva:** `docs/PROJECT_CONTEXT.md`  
> **Restricción dura de esquema:** **0 migraciones SQL nuevas** (`supabase/migrations/*` intacto).

---

## 1. Diagnóstico Forense Exacto (`archivo:línea`)

### 1.1 Vista actual de `Corte de Caja (Shift+F4)` y flujo de hidratación (Turno + Consolidado Día)

1. **Registro de navegación, atajo `Shift+F4` y montaje en Shell POS:**
   - `components/pos/PosAppShell.tsx:4531-4533`: registra el módulo `'CORTE'` con atajo `Shift+F4` cuando `perms.canPerformCashCutShiftF4 === true` (`lib/posTerminalCapabilities.ts:172`, habilitado en `CAJA_PRINCIPAL` y `CAJA_AUXILIAR`, bloqueado en `COMANDERO_PC` y `COMANDERO_ANDROID`).
   - `components/pos/PosAppShell.tsx:724-726`, `4557-4562` y `8804-8807`: activan `setActiveTab('CORTE')` ante cierre interceptado de ventana Desktop (`?tab=CORTE&forceClose=1`) o desde `PosExitConfirmModal`.
   - `components/pos/PosAppShell.tsx:7584-7682`: monta `<PosCashCutView>` pasándole `canViewAllCajas={perms.canViewAllCashRegistersInCut}` (`lib/posTerminalCapabilities.ts:173`, hoy restringido a `isCashRegister && isFullAdminUser`), `sesionActiva`, `resumenDia`, `consolidadoDia={consolidadoDiaVivo}`, `sesionesHoy`, flujos F7/F8, abonos por método, devoluciones y el callback `onExecuteCierre`.
2. **Estructura actual de `PosCashCutView.tsx` (sin Modo Ciego y con expulsión inmediata al cerrar):**
   - `components/pos/PosCashCutView.tsx:249-1341`:
     - Cabecera (`565-615`): renderiza selector de pestañas (`1. Cuadre de Mi Turno Actual` vs `2. Cierres de Cajas y Consolidado Día`) solo si `canViewAllCajas === true` (`573-595`), más los botones `Abrir Caja Registradora (F10)`, `Imprimir Corte` (`598-605`) y `Exportar Corte (.xlsx)` (`606-613`) **siempre habilitados con el turno abierto**.
     - Pestaña `MI_TURNO` (`618-1208`): expone permanentemente en pantalla abierta las **4 tarjetas KPI superiores** (`621-656`: Total Vendido, Efectivo Esperado en Cajón, Medios Electrónicos Esperados, Crédito / Recaudo Cartera), **`1. Conciliación del Cajón y Arqueo`** + **`ARQUEO MEDIOS ELECTRÓNICOS`** (`660-795`), **`2. Totalizado por Medio de Pago`** + **`Desglose Fiscal DIAN`** (`957-1126`) y **`3. Bitácora Cronológica del Turno`** con saldos acumulados + **`Eventos Operativos`** (`1129-1206`). **No existe Modo Ciego por defecto ni Botón Ojo con autenticación Admin.**
     - Pestaña `CONSOLIDADO_CAJAS` (`1210-1338`): muestra KPIs globales del restaurante y tarjetas por sesión en `sesionesOrdenadas` (`1246-1334`), inaccesible para cajeros `OPERATIVO_POS` en `CAJA_PRINCIPAL` incluso cuando todas las cajas del día ya ejecutaron su Cierre Z.
   - **Causa exacta de la expulsión inmediata post-cierre (sin comprobante ni reimpresión):**
     - En `components/pos/PosAppShell.tsx:7625-7676`, `onExecuteCierre` ejecuta `executePosAction(tipo, ...)` y, **en la misma promesa antes de retornar**, invoca `lanGetState(...)` + `applyPosPayload(...)` (`7654-7664`) o `await fetchPosState('full', { force: true })` (`7666-7672`).
     - Al hidratar el estado post-cierre, `sesionActiva` pasa a `null`. En el siguiente render inmediato, `PosAppShell.tsx:4860-4864` entra en `if (!isComanderoMode && !sesionActiva)` y reemplaza todo el árbol POS por `<PosOpenShiftGate>` (`fixed inset-0 z-[10000]`), desmontando `<PosCashCutView>` y haciendo inalcanzable el bloque `ultimoCierreResumen` (`PosCashCutView.tsx:941-953`).
3. **Hidratación y cálculo de turno/consolidado en las 3 capas:**
   - **Backend Online (`GET /api/pos`):** `app/api/pos/route.ts:298-408` obtiene sesiones, órdenes, salidas, alertas, devoluciones y créditos vía `rpc_pos_snapshot_delta` (`supabase/migrations/20261217160000_grupos_f1_tres_niveles_y_bandeja_sola.sql:1069-1165`) o consultas fallback; construye `resumenTurnoCaja` (`741-750`), `consolidadoDia` (`752-763`) y `sesionesHoy` (`766-816`).
   - **Persistencia Cierre Online (`POST /api/pos`):** `app/api/pos/route.ts:3280-3351` despacha `CIERRE_PARCIAL_TURNO` / `CIERRE_TOTAL_CAJA` hacia `rpc_calcular_cierre_caja` (`supabase/migrations/20261220170000_cartera_abonos_por_ticket_y_arqueo_multimetodo.sql:20-168`).
   - **Persistencia y Consolidado Offline/LAN (`:4545`):** `src-tauri/src/main.rs:4855-4945` (`compute_shift_totals_on_root`), `4947-5139` (`apply_cierre_turno_on_root`), `5141-6060` (`recompute_consolidado_and_flujo_on_root`) y `8896-8919` (`POST /lan/action`).
   - **Frontend (`PosAppShell.tsx`):** hidrata `sesionesHoy` (`459, 1010-1011`) y deriva `consolidadoDiaVivo` (`2870-2948`).

---

### 1.2 Causa Raíz Exacta de los 2 Bugs Reales en Producción

#### Bug A — Pre-llenado de `Vouchers Datáfono ($)` y `Transferencias ($)` con valores esperados
1. **Inicialización y binding con fallback al esperado (`components/pos/PosCashCutView.tsx:277-278` y `907-928`):**
   - `datafonosContados` y `transfContadas` inician en `null` (`277-278`), pero los inputs en `911-916` y `922-927` renderizan:
     - `value={datafonosContados !== null ? datafonosContados : datafonoEsperado}` con `allowEmpty={false}`.
     - `value={transfContadas !== null ? transfContadas : transferenciaEsperada}` con `allowEmpty={false}`.
   - En `components/ui/CurrencyInput.tsx:19-33`, cuando `allowEmpty === false` y `value` es numérico (`82000` o `0`), el input formatea y pinta inmediatamente `'82.000'` y `'0'`, **revelando al cajero exactamente cuánto espera el sistema en datáfono y transferencias**.
2. **Auto-completado silencioso al enviar (`PosCashCutView.tsx:556-560, 939` y `PosAppShell.tsx:7630-7631`):**
   - El botón de cierre (`939`) solo valida `!efectivoTouched`, permitiendo cerrar sin digitar datáfono ni transferencias.
   - `handleRunCierre` (`558-559`) envía `datafonosContados !== null ? datafonosContados : datafonoEsperado` y `transfContadas !== null ? transfContadas : transferenciaEsperada`, y `PosAppShell.tsx:7630-7631` repite `datafonosContados ?? resumenDia.totalDatafono` y `transfContadas ?? resumenDia.totalTransferencia`.
3. **Test estático heredado que congelaba el bug (`tests/posCashCutCleanUiF4.test.ts:34-37`):**
   - El test de `WP-F4-08` verifica por string literal la presencia de `value={datafonosContados !== null ? datafonosContados : datafonoEsperado}` en `PosCashCutView.tsx`. En `WP-CORTE-02` se actualizará esa aserción para exigir el nuevo contrato de **3 inputs estrictamente vacíos (`""`) sin fallback al esperado**.

#### Bug B — Falso positivo `Cuadre Exacto ($0)` cuando `Esperado: 200.000 | Contado: 0` (`CERRADA PARCIAL`, `Base Inicial: 200.000`, `Total Vendido: 0`)
El falso `Cuadre Exacto ($0)` se produce por **4 defectos encadenados** entre escritura, `LanStore :4545`, enriquecimiento `/api/pos` y renderizado UI:

1. **Eslabón 1 — Desincronización en `LanStore :4545` al cerrar turno con `ventas = 0` (`src-tauri/src/main.rs:4988-5016` vs `5243-5472`):**
   - En `apply_cierre_turno_on_root` (`src-tauri/src/main.rs:4988-5005`), `base_inicial` se busca **únicamente** en `root.get("sesiones")` y como fallback en `root.get("sesionActiva")` (**no busca en `root.get("sesionesHoy")` ni en `root.get("sesionesPorCaja")`, y si `sesionActiva` es `null` o pertenece a otra caja, `base_inicial` cae a `0.0`**).
   - Con `base_inicial = 0.0`, `ventas = 0.0` y `ef_contado = 0.0`, `compute_shift_totals_on_root` devuelve `efectivoEsperado = 0.0` y la línea `5016` calcula `diferencia = 0.0 - 0.0 = 0.0`, persistiendo `diferencia_cuadre: 0.0` (`5063`).
   - Acto seguido, la línea `5112` ejecuta `Self::recompute_consolidado_and_flujo_on_root(root, req_caja_nombre)`, la cual sí recorre `sesionesHoy` (`5183`), lee `efectivo_inicial = 200000.0` del turno (`5243-5248`), calcula `ef_esp = 200000.0` (`5450`) y sobrescribe `s_obj.insert("efectivo_esperado", 200000.0)` (`5471`), **pero jamás recalcula `diferencia_cuadre`**, dejando el objeto con `efectivo_esperado = 200000`, `efectivo_cierre = 0` y `diferencia_cuadre = 0`.
2. **Eslabón 2 — Cierre en Libro de Caja Web y cierres forzados que no escriben `diferencia_cuadre` (`app/api/libros-apoyo/route.ts:582-598` y `app/api/pos/route.ts:1908-1919`):**
   - En `app/api/libros-apoyo/route.ts:582-598` (`action === 'CLOSE_FLUJO_CAJA'`), el `UPDATE` sobre `libro_caja_sesiones` fija `estado = 'CERRADA_PARCIAL'`, `efectivo_cierre = Number(efectivo_cierre || 0)` y además fuerza `valor_datafonos: esParcial ? 0 : ...`, **omitiendo por completo `diferencia_cuadre`** (que permanece en `0` / `NULL` en PostgreSQL aunque `efectivo_inicial = 200000` y `efectivo_cierre = 0`).
3. **Eslabón 3 — Enriquecimiento en `GET /api/pos` sin reconciliar `diferencia_cuadre` ni `roundToColombianCash50` (`app/api/pos/route.ts:766-816`):**
   - La línea `798` calcula `efEsp = Math.max(0, Math.round(baseIni + vEf + abEf + entEf - salSes - devEf))` (sin aplicar `roundToColombianCash50`, a diferencia de `rpc_calcular_cierre_caja` que usa `round_cop_50`) y retorna `{ ...s, efectivo_esperado: efEsp }` **conservando `s.diferencia_cuadre` crudo (`0` o `null`)** aunque `s.estado !== 'ABIERTA'` y `efectivo_cierre (0) - efEsp (200000) === -200000`.
4. **Eslabón 4 — Renderizado y reimpresión en Frontend confiando en `Number(s.diferencia_cuadre || 0)` (`components/pos/PosCashCutView.tsx:1254, 1301-1324` y `549`):**
   - `PosCashCutView.tsx:1254` evalúa `const diff = Number(s.diferencia_cuadre || 0);` en vez de calcular `efectivoContado - efectivoEsperado` a partir del motor canónico cuando `s.estado !== 'ABIERTA'`. Al recibir `diferencia_cuadre = 0` (o `null`), `diff === 0` es verdadero y `1311-1323` muestra el badge verde **`Cuadre Exacto ($0)`** junto a `Esperado: $ 200.000 | Contado: $ 0` (y `handleImprimirSesionRemota` en `549` imprime `Diferencia: $0`).

---

### 1.3 Validación Real de Contraseña/PIN Admin (Online/Offline) y Columnas Reales en BD (0 SQL)

1. **Mecanismo real de autorización Admin existente (reutilizable al 100% para el Botón Ojo):**
   - **Cliente unificado:** `verifyAdminSettingsAccess(credential, { username?, operarios, lanHost, lanKey })` en `lib/posApiClient.ts:254-421` + catálogo de errores `ADMIN_SETTINGS_ERROR_MESSAGES` en `lib/supervisorAuth.ts:16-20`.
   - **Escalón 1 — Online (`POST /api/pos`):** `action: 'VERIFY_ADMIN_SETTINGS_ACCESS'` (`app/api/pos/route.ts:1377-1470`). Soporta `username` opcional + `credential` (contraseña o PIN), validando primero `getServerUsersMap()` / `validateAdminCredentials` y luego `libro_caja_usuarios` activos (`password_sistema`, `pos_pin`, `password_pin`) cruzados con `pos_cargos`, exigiendo `ADMIN`, `GESTOR`, `acceso_admin_total === true` o `SUPER_ADMIN_USERNAMES`.
   - **Escalón 2 — LAN `:4545` Offline (`POST /lan/verify-admin`):** `src-tauri/src/main.rs:10042-10070` invoca `verify_admin_against_operarios` sobre `root["operarios"]` en `LanStore`.
   - **Escalón 3 — Memoria / `localStorage` 100% desconectado:** `lib/posApiClient.ts:349-416` valida contra `OFFLINE_USERS_KEY` (`eliana_offline_users_v1`) y contra `options.operarios` usando hashes SHA-256 salados (`pospin:${op.id}:${cred}` y `pospass:${op.id}:${cred}`) verificando `op.is_admin_authorizer` / `rol_sistema` / `acceso_admin_total`.
2. **Columnas reales en PostgreSQL para turnos y arqueo por canal (`public.libro_caja_sesiones` — 0 migraciones SQL):**
   - En el esquema real de Supabase/PostgreSQL no existe una tabla llamada `pos_turnos`; la entidad canónica de turnos POS es **`public.libro_caja_sesiones`** (auditada en `supabase/migrations/20261220170000_cartera_abonos_por_ticket_y_arqueo_multimetodo.sql:53-168` y `20261221010000_f4_unique_open_shift_and_caja_id.sql:10-25`).
   - **Mapeo exacto 0-SQL de columnas existentes en `public.libro_caja_sesiones`:**
     - Identidad y tiempos: `id`, `fecha`, `caja_id`, `caja_nombre`, `cajero_nombre`, `usuario_username`, `numero_turno`, `hora_apertura`, `hora_cierre`, `duracion_minutos`, `estado` (`'ABIERTA'` | `'CERRADA_PARCIAL'` | `'CERRADA_TOTAL'`), `tipo_cierre` (`'PARCIAL'` | `'TOTAL'`).
     - **Canal Efectivo:** base en `efectivo_inicial`, declarado en `efectivo_cierre`, diferencia persistida en `diferencia_cuadre`.
     - **Canal Datáfono:** declarado persistido en `valor_datafonos` (ya alimentado por `p_datafonos_contados` en `rpc_calcular_cierre_caja` línea `120` y `LanStore` línea `5064`).
     - **Canal Transferencia:** declarado persistido en `valor_otros_medios` (ya alimentado por `p_transferencias_contadas` en `rpc_calcular_cierre_caja` línea `121` y `LanStore` línea `5065`).
     - **Totales y notas:** `venta_pos`, `total_salidas`, `total_ajustes`, `observaciones`, `observaciones_cierre`.
     - **Esperados y diferencias por canal (`efectivo`, `datafono`, `transferencia`, `total`):** derivados de forma exacta e inmutable desde las transacciones vinculadas por `sesion_caja_id` (`pos_ordenes` / `pos_orden_pagos`, `pos_creditos_movimientos`, `libro_caja_registros`, `pos_devoluciones`, `pos_auditoria_eventos`) y expuestos de manera homogénea por `lib/posCashCloseCore.ts` en `POST /api/pos`, `GET /api/pos`, `GET /api/libros-apoyo/auditoria-dia` y `LanStore :4545`.

---

### 1.4 Plantillas Térmicas de Corte, Puente Hardware/PDF, `PosShiftGateModal` y `/admin-pos`

1. **Plantillas actuales de tirilla de corte:**
   - `components/pos/PosCashCutView.tsx:491-552` (`handleImprimirCorte` y `handleImprimirSesionRemota`) arma un `ThermalTicketData` con `isCorteCaja: true` que pasa por `formatThermalTicketText` (`lib/posHardwareBridge.ts:255-315`).
   - **Brechas actuales:** no formatea una tirilla contable dedicada con bloques de **Arqueo y Diferencias por Canal** (`Esperado / Declarado / Diferencia` en Efectivo, Datáfono, Transferencia y `DIFERENCIA NETA TOTAL`), carece de bloque de **Firmas** (`Firma Cajero` / `Recibido / Supervisor`), y **no existe plantilla de `CIERRE Z GENERAL DEL DÍA`**.
2. **Transporte ESC/POS y archivado PDF (`Cortes/` vs `Cierres_y_Tickets/`):**
   - `lib/posHardwareBridge.ts:917-955` (`sendRawTicketOutput`), `2500-2520` (`printSalesReportRawText`) y `2522-2570` (`exportThermalReportPdf`) imprimen texto monoespaciado crudo en `58mm` (`32` cols) u `80mm` (`42`/`48` cols) hacia USB Windows Spooler / TCP `:9100` (`src-tauri/src/winspool_native.rs`) y archivan PDF vía comando Tauri `save_printable_pdf` (`src-tauri/src/main.rs:10755-10790`).
   - `src-tauri/src/main.rs:10746-10752` (`resolve_printable_pdf_subdir`) ya acepta cualquier subcarpeta sanitizada (`sanitize_fs_segment("Cortes") == "Cortes"` → `Impresiones_POS/<YYYY-MM-DD>/Cortes/`).
   - **Compatibilidad sin romper `WP-F4-03` (`tests/posPrintFoldersF4.test.ts:75-102`):** se añade `'Cortes'` al union type `PrintablePdfCategory` (`lib/posHardwareBridge.ts:600-605`), enrutando explícitamente títulos de `CIERRE Z GENERAL` hacia `'Cortes'` en `inferPdfCategoryFromTitle` y pasando `categoria: 'Cortes'` en los helpers de impresión/PDF del Cierre Z General (manteniendo intacto `'Cierres_y_Tickets'` para todos los títulos legacy probados en `posPrintFoldersF4.test.ts`).
3. **`PosShiftGateModal` (`components/pos/PosShiftGateModal.tsx:11-443`, montado en `PosAppShell.tsx:4860-5010`):**
   - En `PosShiftGateModal.tsx:212-221`, cuando `jornadaCerradaTotal === true`, renderiza un aviso estático de jornada cerrada sin acción alguna para consultar o imprimir el **Cierre Z General de Hoy** en `CAJA_PRINCIPAL`.
4. **Vista Web `/admin-pos` y Auditoría Tesorería:**
   - `app/admin-pos/page.tsx:90-258` y `lib/adminPosTabResolver.ts:1-47` exponen hoy 6 pestañas (`CAJAS`, `DISPOSITIVOS`, `USUARIOS`, `MESAS`, `CLIENTES`, `CATEGORIAS`), sin vista de cierres ni emisión de **Cierre Z General**.
   - `app/api/libros-apoyo/auditoria-dia/route.ts:15-393` (usado por `components/libros-apoyo/LibroCajaAuditoriaView.tsx`) ya consulta toda la jornada por `?fecha=YYYY-MM-DD`, pero en la línea `117` filtra `m.tipo === 'ABONO_CREDITO'` (omitiendo `'ABONO'` estándar de `WP-F3-07` y abonos en datáfono/transferencia) y no aplica `roundToColombianCash50` en `227`. Al unificar su cálculo con `lib/posCashCloseCore.ts`, alimentará tanto la nueva pestaña **`CIERRES_Z`** en `/admin-pos` como el botón de `CIERRE Z GENERAL` en `LibroCajaAuditoriaView.tsx`.

---

## 2. Contratos Exactos

### 2.1 Motor Puro `lib/posCashCloseCore.ts` (Cero React, Cero `next/*`)

```ts
// lib/posCashCloseCore.ts
// Invariante estricto: CERO imports de React y CERO imports de next/*

import { roundToColombianCash50 } from '@/lib/colombianCurrency';
import { calcularDiscriminacionImpoconsumo } from '@/lib/impoconsumoCalculator';

export type CashCloseKind = 'X' | 'Z';
export type CuadreStatus = 'EXACTO' | 'SOBRANTE' | 'FALTANTE';

export interface ChannelArqueoInput {
  estadoSesion?: string | null; // 'ABIERTA' | 'CERRADA_PARCIAL' | 'CERRADA_TOTAL' | 'CERRADA'
  baseInicial: number;
  ventasEfectivo: number;
  ventasDatafono: number;
  ventasTransferencia: number;
  ventasCredito: number;
  abonosEfectivo: number;
  abonosDatafono: number;
  abonosTransferencia: number;
  entradasEfectivoF7: number;
  salidasEfectivoF8: number;
  devolucionesEfectivo: number;
  totalPropinas?: number;
  // Valores declarados (obligatorios al cerrar; en sesiones históricas cerradas vienen de efectivo_cierre, valor_datafonos, valor_otros_medios)
  efectivoDeclarado?: number | null;
  datafonoDeclarado?: number | null;
  transferenciaDeclarada?: number | null;
}

export interface ChannelArqueoRow {
  canal: 'EFECTIVO' | 'DATAFONO' | 'TRANSFERENCIA';
  esperado: number;
  declarado: number;
  diferencia: number; // declarado - esperado (negativo = FALTANTE, positivo = SOBRANTE, 0 = EXACTO)
  estado: CuadreStatus;
}

export interface ChannelArqueoSummary {
  isClosed: boolean;
  baseInicial: number;
  totalVendido: number; // ventasEfectivo + ventasDatafono + ventasTransferencia + ventasCredito
  totalAbonosCartera: number;
  efectivo: ChannelArqueoRow;
  datafono: ChannelArqueoRow;
  transferencia: ChannelArqueoRow;
  totalEsperado: number;   // efectivo.esperado + datafono.esperado + transferencia.esperado
  totalDeclarado: number;  // efectivo.declarado + datafono.declarado + transferencia.declarado
  totalDiferencia: number; // totalDeclarado - totalEsperado
  estadoCuadreEfectivo: CuadreStatus;
  estadoCuadreTotal: CuadreStatus;
}

export interface BlindCountFormValidation {
  valid: boolean;
  efectivo: number | null;
  datafono: number | null;
  transferencia: number | null;
  missingFields: Array<'EFECTIVO' | 'DATAFONO' | 'TRANSFERENCIA'>;
}

export interface FiscalDianSummary {
  baseGravable8: number;
  impoconsumo8: number;
  excluido0: number;
  propina0: number;
  totalVentasGravadasMasExcluidas: number;
}

export interface SealedTurnoCloseReceipt {
  sesionId: string;
  fecha: string;
  closeKind: CashCloseKind; // 'X' (Entrega de Turno) | 'Z' (Cierre Definitivo)
  cajaId?: string | null;
  cajaNombre: string;
  esCajaPrincipal: boolean;
  numeroTurno: number;
  cajeroNombre: string;
  horaApertura: string | null;
  horaCierre: string;
  cantidadFacturas: number;
  cantidadAnuladas: number;
  entradasEfectivoF7: number;
  salidasEfectivoF8: number;
  devolucionesEfectivo: number;
  ventasEfectivo: number;
  ventasDatafono: number;
  ventasTransferencia: number;
  ventasCredito: number;
  abonosEfectivo: number;
  abonosDatafono: number;
  abonosTransferencia: number;
  propinasTotal: number;
  consumosInternosTotal: number;
  arqueo: ChannelArqueoSummary;
  fiscalDian: FiscalDianSummary;
  observaciones: string;
}

export interface DailyCajaCloseItem {
  sesionId: string;
  cajaId?: string | null;
  cajaNombre: string;
  numeroTurno: number;
  cajeroNombre: string;
  estado: string;
  tipoCierre: string;
  horaApertura?: string | null;
  horaCierre?: string | null;
  observaciones: string;
  entradasEfectivoF7: number;
  salidasEfectivoF8: number;
  devolucionesEfectivo: number;
  propinasTotal: number;
  arqueo: ChannelArqueoSummary;
}

export interface DailyZGeneralStatus {
  fecha: string;
  operatedBoxesCount: number;
  openShiftsCount: number;
  closedZBoxesCount: number;
  pendingZBoxNames: string[]; // Nombres exactos de cajas con turno ABIERTA o que operaron hoy sin CERRADA_TOTAL
  isZGeneralReady: boolean;   // true ssi operatedBoxesCount >= 1 && openShiftsCount === 0 && pendingZBoxNames.length === 0
  turnosCerrados: DailyCajaCloseItem[];
  allTurnosHoy: DailyCajaCloseItem[];
  totalesGlobales: {
    cantidadFacturas: number;
    cantidadAnuladas: number;
    totalVendidoGlobal: number;
    ventasEfectivoGlobal: number;
    ventasDatafonoGlobal: number;
    ventasTransferenciaGlobal: number;
    ventasCreditoGlobal: number;
    abonosCarteraGlobal: number;
    abonosEfectivoGlobal: number;
    abonosDatafonoGlobal: number;
    abonosTransferenciaGlobal: number;
    baseInicialGlobal: number;
    entradasF7Global: number;
    salidasF8Global: number;
    devolucionesGlobal: number;
    propinasGlobal: number;
    efectivoEsperadoGlobal: number;
    efectivoDeclaradoGlobal: number;
    diferenciaEfectivoGlobal: number;
    datafonoEsperadoGlobal: number;
    datafonoDeclaradoGlobal: number;
    diferenciaDatafonoGlobal: number;
    transferenciaEsperadaGlobal: number;
    transferenciaDeclaradaGlobal: number;
    diferenciaTransferenciaGlobal: number;
    totalEsperadoGlobal: number;
    totalDeclaradoGlobal: number;
    diferenciaNetaGlobal: number;
    estadoCuadreGlobal: CuadreStatus;
  };
  fiscalConsolidadoDian: FiscalDianSummary;
}
```

#### Reglas matemáticas determinísticas obligatorias de `lib/posCashCloseCore.ts`
1. **`computeChannelArqueoSummary(input)` (Fix definitivo de Bug B):**
   - `efectivoEsperado = roundToColombianCash50(Math.max(0, Math.round(baseInicial + ventasEfectivo + abonosEfectivo + entradasEfectivoF7 - salidasEfectivoF8 - devolucionesEfectivo))).rounded`.
   - `datafonoEsperado = Math.max(0, Math.round(ventasDatafono + abonosDatafono))`.
   - `transferenciaEsperada = Math.max(0, Math.round(ventasTransferencia + abonosTransferencia))`.
   - `efectivoDeclarado = Math.max(0, Math.round(Number(input.efectivoDeclarado ?? 0)))`. *(Jamás `if (!contado)` ni fallback a `efectivoEsperado`; `0` es `0` contado).*
   - **Invariante anti-Bug B:** Para toda sesión cerrada (`estado !== 'ABIERTA'`), `efectivo.diferencia` se calcula **siempre** como `Math.round(efectivoDeclarado - efectivoEsperado)`. Ejemplo canónico: `baseInicial = 200_000`, `ventas = 0`, `efectivoDeclarado = 0` → `efectivo.esperado = 200_000`, `efectivo.declarado = 0`, `efectivo.diferencia = -200_000`, `efectivo.estado = 'FALTANTE'`. Incluso si un registro histórico en `libro_caja_sesiones` traía `diferencia_cuadre = 0` o `null`, el motor ignora el campo corrupto y deriva `-200_000` desde `efectivo_cierre - efectivo_esperado`.
   - Para sesiones históricas cerradas donde `valor_datafonos` o `valor_otros_medios` sea `null`/`undefined` (o registros antiguos de `CLOSE_FLUJO_CAJA`), `declarado` toma `Number(valor ?? 0)` y `diferencia = declarado - esperado`.
2. **`validateBlindCountInputs({ efectivoRaw, datafonoRaw, transferenciaRaw })` (Fix definitivo de Bug A):**
   - Recibe los 3 strings crudos digitados por el cajero.
   - Si cualquiera de los 3 strings está vacío (`raw.trim() === ''`) o no contiene dígitos válidos `>= 0`, retorna `valid: false` e identifica los campos faltantes en `missingFields`.
   - Solo retorna `valid: true` cuando el cajero ingresó explícitamente un entero `>= 0` en **cada uno de los 3 campos** (permitiendo `"0"` cuando fue tecleado conscientemente).
3. **`evaluateDailyZGeneralStatus(params)`:**
   - Excluye terminales `tipo_terminal === 'COMANDERO_SALON'`.
   - Identifica todas las cajas de facturación que operaron en `fecha` (tienen al menos 1 sesión en `sesionesHoy` o al menos 1 orden facturada en `fecha`, más cualquier caja del catálogo con `turno_abierto === true` en `fecha`).
   - Por cada caja que operó en `fecha`:
     - Si tiene alguna sesión con `estado === 'ABIERTA'`, incrementa `openShiftsCount` y agrega el nombre de la caja a `pendingZBoxNames`.
     - Si no tiene sesión `'ABIERTA'`, pero tampoco tiene ninguna sesión con `estado === 'CERRADA_TOTAL'` (ni `tipo_cierre === 'TOTAL'`, p. ej. quedó solo con un relevo `CERRADA_PARCIAL`), también la incluye en `pendingZBoxNames`.
   - `isZGeneralReady = operatedBoxesCount >= 1 && openShiftsCount === 0 && pendingZBoxNames.length === 0`.
   - Suma todos los turnos cerrados del día (`CERRADA_PARCIAL` + `CERRADA_TOTAL`) para consolidar ventas, bases iniciales de cada turno, F7, F8, devoluciones, abonos, esperados, declarados, diferencias por canal y desglose DIAN del día.
4. **Formateadores térmicos monoespaciados (`32` cols para `58mm`, `42`/`48` cols para `80mm`):**
   - **`buildTurnoCloseThermalTicket(receipt, empresaHeader, cols)`**:
     1. **Identificación:** Nombre comercial, NIT/régimen, título exacto (`CIERRE X - ENTREGA DE TURNO` o `CIERRE Z - CIERRE DEFINITIVO`), Caja, Turno #, Cajero, Hora Apertura y Hora Cierre.
     2. **Resumen de Ventas y Flujo de Caja:** Base inicial, Ventas (`Efectivo`, `Datáfono`, `Transferencia`, `Crédito`, `Total Vendido`), Abonos cartera (`Efectivo`, `Datáfono`, `Transferencia`), Entradas F7, Salidas F8, Devoluciones Efectivo, Propinas/Serv. Voluntario, Desglose DIAN (`Base Gravable 8%`, `Impoconsumo 8%`, `Excluido 0%`), Cantidad de facturas y anulaciones.
     3. **Arqueo y Diferencias por Canal (obligatorio):**
        - `EFECTIVO`: `Esperado` / `Declarado` / `Diferencia`
        - `DATAFONO`: `Esperado` / `Declarado` / `Diferencia`
        - `TRANSFERENCIA`: `Esperado` / `Declarado` / `Diferencia`
        - `DIFERENCIA NETA TOTAL`: monto + etiqueta (`CUADRE EXACTO`, `SOBRANTE` o `FALTANTE`).
     4. **Observaciones** (si existen) + líneas `FIRMA CAJERO: _______________` y `RECIBIDO / SUPERVISOR: ______`.
   - **`buildDailyZGeneralThermalTicket(status, empresaHeader, cols)`**:
     1. **Cabecera:** Establecimiento + NIT, título **`CIERRE Z GENERAL DEL DIA`**, Fecha de jornada y Hora de emisión.
     2. **Resumen por Caja / Turno Cerrado:** Caja, `Turno #N`, Cajero, Tipo (`X`/`Z`), Total Vendido, Total Declarado, Diferencia del turno (`EXACTO $0` / `SOBRANTE +$X` / `FALTANTE -$X`) y `Obs:` si registró novedades.
     3. **Gran Total Consolidado del Establecimiento:** Total Vendido Global (`N` facturas, `M` anuladas), Efectivo Global, Datáfonos Global, Transferencias Global, Crédito/Cartera Global, Abonos Cartera Global, Base Inicial Global, Entradas F7 Global, Salidas F8 Global, Devoluciones Global, Propinas Global.
     4. **Cuadre Consolidado de Arqueo:** por canal (`Efectivo`, `Datáfono`, `Transferencia`) y **Total Global**: `Esperado Global` vs `Declarado Global` vs **`DIFERENCIA NETA CONSOLIDADA`** (`EXACTO` / `SOBRANTE` / `FALTANTE`).
     5. **Desglose Fiscal DIAN Consolidado del Día** (`Base Gravable 8%`, `Impoconsumo 8%`, `Excluido 0%`, `Total`) + líneas de firma (`Responsable Cierre` / `Administración`).

---

### 2.2 Contrato de Flujo UI: Modo Ciego + Botón Ojo Admin + Comprobante Post-Cierre + 3 Accesos Z General

1. **Modo Ciego por Defecto (`isSupervisorUnlocked === false` al montar `PosCashCutView` en `CAJA_PRINCIPAL` y `CAJA_AUXILIAR`):**
   - **Ocultos al 100% en el DOM (no solo CSS `opacity`):**
     - Las 4 tarjetas KPI superiores.
     - El desglose de `1. Conciliación del Cajón y Arqueo` (base, ventas efectivo, abonos, F7, F8, devoluciones, `Efectivo Esperado en Cajón` y `ARQUEO MEDIOS ELECTRÓNICOS`).
     - La columna `2. Totalizado por Medio de Pago (Turno)`, `Desglose Fiscal DIAN`, propinas y consumos internos.
     - La columna `3. Bitácora Cronológica del Turno`, anulaciones con montos y `Eventos Operativos`.
     - Los botones superiores `Imprimir Corte` y `Exportar Corte (.xlsx)` mientras el turno esté `ABIERTA` en modo ciego.
     - La pestaña `2. Cierres de Cajas y Consolidado Día` mientras `dailyZStatus.openShiftsCount > 0` (o `!dailyZStatus.isZGeneralReady`) y `!isSupervisorUnlocked`.
   - **Visible únicamente en Modo Ciego:**
     - Cabecera limpia: `Caja`, `Turno #`, `Cajero`, `Hora de apertura`, botón `Abrir Caja Registradora (F10)` y botón **`Ver cifras esperadas / Modo Supervisor`** (icono `Eye`).
     - Tarjeta centrada limpia de Declaración de Arqueo Ciego:
       - Selector `Entrega de Turno (X)` vs `Cierre Final Día (Z)` + guard de domicilios contraentrega pendientes (conteo sin filtrar esperados de caja).
       - 3 campos `CurrencyInput` inicializados en `""` (nunca auto-llenados):
         1. `Efectivo físico contado en cajón ($ COP) *`
         2. `Vouchers Datáfono ($ COP) *`
         3. `Transferencias ($ COP) *`
       - `Observaciones del turno` + botón `Ejecutar Entrega de Turno (X)` / `Ejecutar Cierre Final Día (Z)` (habilitado solo cuando `validateBlindCountInputs` retorna `valid === true` y `domicilioCutGuard.allowed === true`).
       - Diálogo compacto de confirmación pre-sellado: *"Una vez confirmado, los valores declarados quedan sellados y no podrán modificarse"* listando los 3 valores declarados por el cajero + botones `Volver a revisar` y `Confirmar y Sellar Cierre`.
2. **Botón Ojo Admin (`Eye` / `EyeOff`):**
   - Al pulsar `Ver cifras esperadas / Modo Supervisor`, abre modal compacto (`ElianaModalScope`) con campo opcional `Usuario Admin` y campo obligatorio `Contraseña o PIN Admin` (con toggle `Eye`/`EyeOff`), validado mediante `verifyAdminSettingsAccess(credential, { username, operarios, lanHost: effectiveLanHost })`.
   - Si valida `OK`: cambia `isSupervisorUnlocked = true` en estado local efímero de `PosCashCutView`, revelando la vista completa actual (KPIs, Conciliación, Medios, DIAN, Bitácora, `Imprimir Corte`, `Exportar .xlsx` y pestaña `2. Cierres de Cajas y Consolidado Día`) **sin modificar los 3 inputs de conteo**, y muestra botón **`Ocultar cifras (Volver a modo ciego)`**. Al desmontar `PosCashCutView` (cambiar de módulo POS o cerrar sesión) se restablece automáticamente a modo ciego.
   - Si falla o se cancela: muestra mensaje claro (`ADMIN_SETTINGS_ERROR_MESSAGES[res.code]`) y permanece en modo ciego.
3. **Modal Comprobante Inmutable Post-Cierre (`PosCashCloseReceiptModal.tsx`):**
   - Renderizado en `PosAppShell.tsx` con prioridad superior a `PosOpenShiftGate` (`z-[10050]`) inmediatamente tras persistir el Cierre X o Z.
   - Muestra encabezado del cierre sellado, badge semántico (`Cuadre Exacto ($0)` verde / `Sobrante (+$X)` azul-ámbar / `Faltante (-$X)` rojo sobre la diferencia total y detalle por canal), tabla `Esperado | Declarado | Diferencia` para **Efectivo**, **Datáfono**, **Transferencia** y **Total Arqueo**, resumen de ventas/flujo/DIAN/observaciones, botón **`Imprimir Tirilla de Corte`** (reimpresión ilimitada con `allowDuplicate: true`) y botón **`Abrir Nuevo Turno`** (si fue X) o **`Finalizar y Cerrar Sesión`**.
4. **Los 3 Puntos de Acceso Sin Encierros al Cierre Z General:**
   - **`CAJA_AUXILIAR`:** jamás muestra controles ni tirilla de Cierre Z General; tras su Cierre Z solo muestra su comprobante individual, imprime su tirilla y cierra sesión.
   - **Acceso 1 — En `PosCashCloseReceiptModal` de `CAJA_PRINCIPAL`:** cuando `esCajaPrincipal && receipt.closeKind === 'Z' && dailyZStatus.isZGeneralReady`, muestra bloque verde **`Jornada Lista — Todas las cajas cerraron Z`** (sin PIN Admin) con:
     - **`Imprimir Cierre Z General del Día`** (imprime tirilla consolidada + archiva PDF en `Cortes/` sin salir del modal).
     - **`Ver Consolidado del Día / Exportar (.xlsx)`** (cierra el modal y abre en `PosAppShell` el modo **`readOnlyDailyCloseView`** sobre la pestaña `2. Cierres de Cajas y Consolidado Día`, manteniendo bloqueadas las ventas/facturación y mostrando barra superior limpia con `Imprimir Cierre Z General`, `Exportar Consolidado (.xlsx)` y botón fijo **`Cerrar Sesión`**).
   - **Acceso 2 — En `PosOpenShiftGate` (`PosShiftGateModal.tsx`) de `CAJA_PRINCIPAL`:** cuando `isPrincipalCaja && dailyZStatus.isZGeneralReady` (`0` turnos abiertos hoy y `>= 1` cierre Z hoy), muestra tarjeta verde con botones **`Ver Consolidado / Exportar (.xlsx)`** (abre `readOnlyDailyCloseView` sin abrir turno nuevo) e **`Imprimir Cierre Z General de Hoy`** (impresión directa sin PIN Admin).
   - **Acceso 3 — En Web (`/admin-pos` pestaña `CIERRES_Z` + `LibroCajaAuditoriaView`):** selector de fecha (hoy o históricos) con tarjetas de arqueo por caja/turno, tabla consolidada de arqueo global, desglose DIAN, **`Imprimir Tirilla Cierre Z General`** (`58mm`/`80mm` + PDF) y **`Exportar Consolidado (.xlsx)`**.

---

## 3. Plan Atómico de Implementación para Helium Medium (`WP-CORTE-01` a `WP-CORTE-03`)

### `WP-CORTE-01` — Motor Puro `lib/posCashCloseCore.ts`, Fix Estructural Bug B (`Backend + LanStore :4545`) y Plantillas Térmicas X/Z + Z General
- **Archivos a crear:**
  - `lib/posCashCloseCore.ts` (motor puro, **0 imports React**, **0 imports `next/*`**)
  - `tests/posCashCloseCore.test.ts`
- **Archivos a modificar:**
  - `components/pos/types.ts` (extender `CierreResumen` y `SesionCajaResumenHoy` con `datafono_esperado`, `transferencia_esperada`, `diferencia_efectivo`, `diferencia_datafono`, `diferencia_transferencia`, `diferencia_total`, `estado_cuadre`)
  - `app/api/pos/route.ts` (en `GET` líneas `766-816` usar `computeChannelArqueoSummary` con `roundToColombianCash50` y recalcular `diferencia_cuadre` real en sesiones cerradas; en `POST` `CIERRE_PARCIAL_TURNO`/`CIERRE_TOTAL_CAJA` líneas `3280-3351` enriquecer `resumen` retornado con desglose completo por canal sin tocar `supabase/migrations/*`)
  - `app/api/libros-apoyo/route.ts` (en `CLOSE_FLUJO_CAJA` líneas `582-598`: calcular `efectivoEsperado` real de la sesión, persistir `diferencia_cuadre = efectivoCierre - efectivoEsperado` y no pisar con `0` `valor_datafonos`/`valor_otros_medios` en cierres parciales)
  - `app/api/libros-apoyo/auditoria-dia/route.ts` (líneas `115-245`: incluir `m.tipo === 'ABONO' || m.tipo === 'ABONO_CREDITO'` para efectivo, datáfono y transferencia, redondear `efectivoEsperado` con `roundToColombianCash50` y exponer `dailyZGeneralStatus` / desglose DIAN consolidado)
  - `src-tauri/src/main.rs` (en `apply_cierre_turno_on_root` líneas `4988-5018`: resolver `base_inicial` buscando en `sesionesHoy`, `sesiones`, `sesionesPorCaja` y `sesionActiva` verificando coincidencia de `id`/`caja_nombre`; en `recompute_consolidado_and_flujo_on_root` líneas `5450-5472`: para toda sesión `estado != "ABIERTA"`, recalcular siempre `diferencia_cuadre = efectivo_cierre - ef_esp`, además de `datafono_esperado`, `transferencia_esperada` y `diferencia_total`; añadir tests unitarios Rust del caso `Base 200.000, Ventas 0, Contado 0 -> -200.000`)
- **Criterios de verificación `WP-CORTE-01`:**
  - `npx tsc --noEmit`, `npx vitest run tests/posCashCloseCore.test.ts` y `cargo test --manifest-path src-tauri/Cargo.toml` en verde.
  - Caso exacto de producción `Base Inicial: 200.000, Total Vendido: 0, Contado: 0` devuelve `efectivo.esperado = 200000`, `efectivo.declarado = 0`, `efectivo.diferencia = -200000`, `estado = 'FALTANTE'` en TS, `/api/pos` y Rust `:4545`.

---

### `WP-CORTE-02` — Rediseño `Corte de Caja (Shift+F4)`: Arqueo Ciego + Fix Bug A + Botón Ojo Admin + Modal Comprobante Inmutable Post-Cierre
- **Archivos a crear:**
  - `components/pos/PosCashCloseReceiptModal.tsx` (cero `next/*`; vista/modal inmutable post-cierre con tabla comparativa `Esperado | Declarado | Diferencia` por los 3 canales + Total, reimpresión ilimitada de tirilla X/Z y bloque Acceso 1 a Cierre Z General en `CAJA_PRINCIPAL`)
  - `tests/posBlindCashCutAndReceipt.test.tsx`
- **Archivos a modificar:**
  - `components/pos/PosCashCutView.tsx`:
    1. Activar **Modo Ciego por defecto** (`isSupervisorUnlocked = false` al montar en `CAJA_PRINCIPAL` y `CAJA_AUXILIAR`), ocultando KPIs, Conciliación, Medios de Pago, DIAN, Bitácora, Eventos con montos, botones `Imprimir Corte` / `Exportar Corte (.xlsx)` en turno abierto y pestaña `2` mientras haya cajas pendientes de Z.
    2. **Fix Bug A:** reemplazar estados numéricos pre-llenados por strings vacíos (`efectivoRaw = ''`, `datafonoRaw = ''`, `transferenciaRaw = ''`), sin pre-llenar jamás desde `datafonoEsperado` ni `transferenciaEsperada`, exigiendo `validateBlindCountInputs` (`>= 0` digitado en los 3 campos) + diálogo de confirmación de sellado inmutable.
    3. Incorporar **Botón Ojo (`Ver cifras esperadas / Modo Supervisor`)** con modal compacto (usuario opcional + contraseña/PIN Admin validado vía `verifyAdminSettingsAccess` online/LAN/offline) y botón `Ocultar cifras (Volver a modo ciego)`.
    4. En pestaña `2. Cierres de Cajas y Consolidado Día`: mostrar barra de estado `Consolidado Parcial en Curso — Faltan X caja(s) por Cierre Z` (con nombres exactos) vs `Jornada Lista — Todas las cajas cerraron Z`, corregir el badge de cada tarjeta usando `computeChannelArqueoSummary` (erradicando el falso `Cuadre Exacto ($0)`), y usar `buildTurnoCloseThermalTicket` en `Imprimir Copia`.
  - `components/pos/PosAppShell.tsx` (líneas `4860-4905` y `7584-7682`):
    1. Eliminar fallbacks `?? resumenDia.totalDatafono` y `?? resumenDia.totalTransferencia` en `onExecuteCierre`.
    2. Capturar `SealedTurnoCloseReceipt` antes de ceder la pantalla a `PosOpenShiftGate`, montando `<PosCashCloseReceiptModal>` para que el cajero vea su cuadre/diferencias y reimprima su tirilla X/Z sin ser expulsado abruptamente.
  - `tests/posCashCutCleanUiF4.test.ts` (actualizar líneas `33-38` al nuevo contrato sin pre-llenado, conservando el resto de invariantes `WP-F4-08`).
- **Criterios de verificación `WP-CORTE-02`:**
  - `npx tsc --noEmit` y `npm run test:unit` en verde, validando 0 fugas de montos esperados en el DOM en Modo Ciego, desbloqueo/re-ocultamiento con Botón Ojo Admin (online y offline), bloqueo de submit con cualquiera de los 3 campos vacío, aceptación de `0` explícito y permanencia del comprobante post-cierre con reimpresión.

---

### `WP-CORTE-03` — Cierre Z General en los 3 Puntos de Acceso Sin Encierros + PDF en `Cortes/` + Web `/admin-pos` + 6 Compuertas de Cierre
- **Archivos a crear:**
  - `components/admin-pos/AdminPosCierresZTab.tsx` (cero `next/*`; consulta por fecha hoy/histórico, estado de cajas, detalle de arqueos por turno, consolidado global + DIAN, impresión `CIERRE Z GENERAL` 58mm/80mm + PDF y exportación `.xlsx`)
  - `tests/posDailyZGeneralConsolidado.test.tsx`
- **Archivos a modificar:**
  - `lib/posHardwareBridge.ts`:
    1. Extender `PrintablePdfCategory` con `'Cortes'` y enrutar títulos `'CIERRE Z GENERAL'` a `'Cortes'` en `inferPdfCategoryFromTitle` (manteniendo `'Cierres_y_Tickets'` para todos los títulos existentes en `tests/posPrintFoldersF4.test.ts`).
    2. Añadir helper `printCashCloseThermalTicket({ title, rawText, consecutivo, categoria, anchoMm, configOverride, printerIpOverride, targetLanHost, isLocalToCurrentTerminal })` que imprime con `allowDuplicate: true` y archiva respaldo PDF automático (`Cortes/` para `CIERRE Z GENERAL` y `Cierres_y_Tickets/` o `Cortes/` según corresponda).
  - `src-tauri/src/main.rs` (extender test `wp_f4_03_printable_pdf_categories_and_sanitize` verificando `"Cortes"` en `resolve_printable_pdf_subdir`).
  - `components/pos/PosCashCutView.tsx` (soportar prop `readOnlyDailyClosedMode?: boolean` que abre directamente la pestaña `2. Cierres de Cajas y Consolidado Día` en jornada cerrada con botones `Imprimir Cierre Z General del Día`, `Exportar Consolidado (.xlsx)` y `Cerrar Sesión`).
  - `components/pos/PosShiftGateModal.tsx` (Acceso 2: en `CAJA_PRINCIPAL`, cuando `dailyZStatus?.isZGeneralReady === true`, mostrar bloque verde con botones **`Ver Consolidado / Imprimir Cierre Z General de Hoy`** sin abrir turno nuevo y sin pedir PIN Admin; jamás mostrarlo en `CAJA_AUXILIAR`).
  - `components/pos/PosAppShell.tsx` (conectar Acceso 1 desde `PosCashCloseReceiptModal` y Acceso 2 desde `PosOpenShiftGate` hacia el modo `readOnlyDailyCloseView` con facturación/ventas bloqueadas y botón fijo `Cerrar Sesión` en barra superior).
  - `lib/adminPosTabResolver.ts` y `app/admin-pos/page.tsx` (Acceso 3: agregar pestaña `'CIERRES_Z'` — `Cierres y Z General` montando `<AdminPosCierresZTab />`).
  - `components/libros-apoyo/LibroCajaAuditoriaView.tsx` (agregar acción directa `Imprimir Cierre Z General` en vista de Tesorería/Arqueos reutilizando `buildDailyZGeneralThermalTicket`).
  - `docs/PROJECT_CONTEXT.md` (documentar `lib/posCashCloseCore.ts`, Modo Ciego + Ojo Admin, `PosCashCloseReceiptModal` y los 3 accesos al Cierre Z General manteniéndolo estrictamente `< 350` líneas).
- **Las 6 Compuertas Obligatorias de Cierre (ejecutar al finalizar `WP-CORTE-03`):**
  1. **Auditoría de invariantes:** verificar `0` migraciones SQL nuevas (`git status supabase/migrations`), `0` imports `next/*` en `lib/*`, `hooks/pos/*`, `components/pos/*`, `components/comandero/*` y `components/admin-pos/*`, `0` exports no-HTTP en `app/api/**/route.ts`, tests solo en `tests/` (cero `__tests__/`), finales de línea LF (`\n`) y `docs/PROJECT_CONTEXT.md < 350` líneas.
  2. **TypeScript estricto:** `npx tsc --noEmit`
  3. **Tests unitarios Vitest:** `npm run test:unit`
  4. **Tests unitarios Rust Tauri:** `cargo test --manifest-path src-tauri/Cargo.toml`
  5. **Build Web Next.js:** `npm run build`
  6. **Builds Desktop + Android UI + Check Rust:** `npm run pos:build:ui` + `npm run comandero:build:ui` + `cargo check --manifest-path src-tauri/Cargo.toml`

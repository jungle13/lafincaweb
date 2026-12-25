/**
 * Tabla canónica de acciones POS, normalización de alias retrocompatibles
 * y estrategia de enrutamiento LAN-First (:4545 vs Cloud vs Cola local).
 *
 * Módulo puro: CERO imports de React ni `next/*`.
 */

export type TerminalBusStrategy = 'LAN_PRIMARY_4545' | 'CLOUD_DIRECT' | 'LOCAL_OFFLINE_QUEUE';

export const POS_ACTION_ALIAS_MAP: Readonly<Record<string, string>> = Object.freeze({
  ELIMINAR_ITEM_PENDIENTE: 'ANULAR_ITEM_ORDEN',
  ACTUALIZAR_CANTIDAD: 'ACTUALIZAR_ITEM_PRECIO_CANTIDAD',
  AVANZAR_KDS_COCINA: 'ACTUALIZAR_ESTADO_COCINA',
  MARCAR_IMPRESION_REMOTA: 'CONFIRMAR_IMPRESION_REMOTA',
  ANULAR_ORDEN: 'ANULAR_ORDEN_COMPLETA',
  ESTADO_MANUAL_MESA: 'CAMBIAR_ESTADO_MANUAL_MESA',
});

export const EPHEMERAL_NO_OUTBOX_ACTIONS: ReadonlySet<string> = new Set([
  'PROBAR_IMPRESION_TERMINAL',
  'ENCOLAR_IMPRESION_COMANDA',
  'CONFIRMAR_IMPRESION_REMOTA',
  'MARCAR_IMPRESION_REMOTA',
]);

export const CLOUD_ONLY_CATALOG_ADMIN_ACTIONS: ReadonlySet<string> = new Set([
  'GUARDAR_PRODUCTO_POS',
  'ELIMINAR_PRODUCTO_POS',
  'AJUSTAR_INVENTARIO_POS',
  'GUARDAR_COMPUESTO_PRODUCTO',
  'GUARDAR_SUGERENCIA_MENU_DIA',
  'GUARDAR_OPCIONES_MENU_DIA',
  'GUARDAR_GRUPO_CONFIGURABLE',
  'CONVERTIR_O_REVERTIR_GRUPO',
  'TOMAR_PEDIDO_CRM_EN_CAJA',
  'CREAR_INSUMO_RAPIDO_POS',
]);

export const CANONICAL_POS_ACTIONS: ReadonlySet<string> = new Set([
  // Órdenes e ítems
  'ABRIR_O_AGREGAR_ORDEN',
  'ACTUALIZAR_ITEM_PRECIO_CANTIDAD',
  'ACTUALIZAR_ITEM_GRUPO_ORDEN',
  'ACTUALIZAR_NOTA_ITEM',
  'ACTUALIZAR_NOTA_ORDEN',
  'ANULAR_ITEM_ORDEN',
  'ANULAR_ORDEN_COMPLETA',
  'ASIGNAR_MESERO_ORDEN',
  'ASIGNAR_CLIENTE_ORDEN',
  'BLOQUEAR_ORDEN_COBRO',
  'LIBERAR_ORDEN_COBRO',
  // Menú del día y comandas
  'APLICAR_RECARGO_MENU_DIA',
  'ENVIAR_COMANDA',
  'IMPRIMIR_PRECUENTA',
  // KDS cocina
  'ACTUALIZAR_ESTADO_COCINA',
  // Mesas y canales
  'CAMBIAR_CANAL_ORDEN',
  'CAMBIAR_ESTADO_MANUAL_MESA',
  'UNIR_MESAS',
  'UNIR_MESA_CONTIGUA',
  'SEPARAR_MESA_CONTIGUA',
  // Domicilios
  'ASIGNAR_DOMICILIARIO_ORDEN',
  'ACTUALIZAR_DATOS_DOMICILIO',
  'ACTUALIZAR_ESTADO_DOMICILIO',
  'DESPACHAR_DOMICILIO_CONTRAENTREGA',
  // Facturación, pagos parciales y devoluciones
  'REGISTRAR_PAGO_PARCIAL',
  'ELIMINAR_PAGO_PARCIAL',
  'FACTURAR_ORDEN',
  'FACTURAR_SUBCUENTA_ORDEN',
  'ANULAR_TICKET_FACTURADO',
  'DEVOLVER_ITEM_FACTURADO',
  'DEVOLVER_TICKET_COMPLETO',
  // Turnos, cierres, cajón y flujo de caja
  'ABRIR_TURNO_CAJA',
  'CIERRE_PARCIAL_TURNO',
  'CIERRE_TOTAL_CAJA',
  'CERRAR_TURNO_CAJA',
  'REABRIR_JORNADA_ADMIN',
  'REGISTRAR_APERTURA_CAJON_SIN_VENTA',
  'MOVIMIENTO_EFECTIVO_CAJA',
  // Cartera y clientes
  'REGISTRAR_ABONO_CREDITO',
  'CREAR_CLIENTE_POS',
  'ACTUALIZAR_CLIENTE_POS',
  'ELIMINAR_CLIENTE_POS',
  // Catálogo / inventario / CRM (Cloud-only)
  'GUARDAR_PRODUCTO_POS',
  'ELIMINAR_PRODUCTO_POS',
  'AJUSTAR_INVENTARIO_POS',
  'GUARDAR_COMPUESTO_PRODUCTO',
  'GUARDAR_SUGERENCIA_MENU_DIA',
  'GUARDAR_OPCIONES_MENU_DIA',
  'GUARDAR_GRUPO_CONFIGURABLE',
  'CONVERTIR_O_REVERTIR_GRUPO',
  'TOMAR_PEDIDO_CRM_EN_CAJA',
  'CREAR_INSUMO_RAPIDO_POS',
  // Impresión remota / terminal / sincronización
  'ENCOLAR_IMPRESION_COMANDA',
  'CONFIRMAR_IMPRESION_REMOTA',
  'PROBAR_IMPRESION_TERMINAL',
  'VINCULAR_TERMINAL_LAN',
  'VERIFY_ADMIN_SETTINGS_ACCESS',
  'SYNC_OUTBOX_BATCH',
]);

export function normalizePosActionAlias(rawAction: string): string {
  const cleaned = String(rawAction || '').trim().toUpperCase();
  return POS_ACTION_ALIAS_MAP[cleaned] || cleaned;
}

export function resolveTerminalBusStrategy(params: {
  usesPrimaryLanBusFirst: boolean;
  lanHostReachable: boolean;
  isCloudOnline: boolean;
  action?: string;
}): TerminalBusStrategy {
  const normalizedAction = params.action ? normalizePosActionAlias(params.action) : '';
  const isCloudOnlyAdminAction = Boolean(
    normalizedAction && CLOUD_ONLY_CATALOG_ADMIN_ACTIONS.has(normalizedAction)
  );

  if (isCloudOnlyAdminAction) {
    return params.isCloudOnline ? 'CLOUD_DIRECT' : 'LOCAL_OFFLINE_QUEUE';
  }

  if (params.usesPrimaryLanBusFirst && params.lanHostReachable) {
    return 'LAN_PRIMARY_4545';
  }

  if (params.isCloudOnline) {
    return 'CLOUD_DIRECT';
  }

  return 'LOCAL_OFFLINE_QUEUE';
}

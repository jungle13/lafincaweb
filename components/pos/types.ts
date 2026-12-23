import type { CargoPermissions, PosCargoRecord } from '@/lib/rbacPermissions';
import type { CashierTicketVisibilityFilter } from '@/lib/posCashierTicketFilter';

export type PosTab = 'VENTAS' | 'MESAS' | 'DOMICILIOS' | 'CRM_PEDIDOS' | 'CLIENTES' | 'CARTERA' | 'COCINA' | 'PRODUCTOS' | 'INVENTARIO' | 'VENTAS_DIA' | 'CORTE';

export type EstadoCocinaKds = 'PENDIENTE' | 'NUEVO' | 'PREPARANDO' | 'LISTO' | 'ENTREGADO';

export interface PosDispositivo {
  id: string;
  nombre: string;
  tipo: 'IMPRESORA_TERMICA' | 'CAJON_MONEDERO' | 'PANTALLA_KDS' | 'LECTOR_BARRAS';
  conexion: 'LAN_9100' | 'USB_WINDOWS' | 'HID_USB' | 'TERMINAL_APP';
  direccion: string;
  rol_uso: 'RECIBOS_CAJA' | 'COMANDAS_COCINA' | 'AMBOS' | 'KDS_COCINA' | 'SIN_ASIGNAR';
  caja_asignada_id?: string | null;
  caja_host_usb_id?: string | null;
  host_ip_lan?: string | null;
  nombre_monedero?: string | null;
  modelo_monedero?: string | null;
  tiene_monedero_rj11: boolean;
  modelo_hardware: string;
  ancho_papel: number;
  es_contingencia_cocina: boolean;
  estado_conexion: string;
  ultima_deteccion_at?: string | null;
  activo: boolean;
}

export type PosCargo = PosCargoRecord;

export interface OperarioPos {
  id: string;
  username: string;
  nombre_cajero: string;
  cargo_area: string;
  telefono?: string;
  correo?: string;
  rol_sistema?: string;
  has_pin?: boolean;
  pin_hash?: string;
  pass_hash?: string;
  is_admin_authorizer?: boolean;
  permisos_override?: Partial<CargoPermissions> | null;
  acceso_admin_total?: boolean;
  acceso_pos_caja?: boolean;
  acceso_comandas?: boolean;
  es_domiciliario?: boolean;
  aplica_consumo_personal?: boolean;
}

export type ModoPrecioGrupo = 'PRECIO_PLATO_BASE' | 'PRECIO_OPCION_PRINCIPAL';

export type PosRootCatalogTab = 'TODAS' | 'MENU_DEL_DIA' | 'GRUPOS';

export type GroupInstanceStatus = 'EN_CONSTRUCCION' | 'COMPLETO';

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
  group_instance_id?: string;
  parent_producto_id?: string;
  parent_nombre?: string;
  es_grupo_menu_dia?: boolean;
  modo_precio?: ModoPrecioGrupo;
  status?: GroupInstanceStatus;
}

export interface PosProductoGrupoOpcion {
  id: string;
  grupo_id: string;
  producto_ref_id?: string | null;
  insumo_ref_id?: string | null;
  nombre: string;
  codigo_rapido?: string | null;
  precio_adicional: number;
  disponible: boolean;
  orden: number;
}

export interface PosProductoGrupo {
  id: string;
  producto_id: string;
  nombre: string;
  orden: number;
  obligatorio: boolean;
  min_selecciones: number;
  max_selecciones: number;
  es_paso_precio_principal?: boolean;
  opciones: PosProductoGrupoOpcion[];
}

export interface PosOrdenItem {
  id: string;
  orden_id: string;
  producto_id: string | null;
  codigo_producto: string;
  nombre_producto: string;
  categoria: string;
  estacion_comanda: string;
  cantidad: number;
  unidad: string;
  precio_unitario: number;
  subtotal: number;
  tarifa_impuesto?: number;
  impuesto_valor?: number;
  notas_comanda: string | null;
  componentes_compuesto?: ComponenteCompuestoElegido[] | null;
  estado_comanda: 'PENDIENTE' | 'COMANDADO' | 'ENTREGADO' | 'ANULADO';
  estado_kds?: 'PENDIENTE' | 'NUEVO' | 'PREPARANDO' | 'LISTO' | 'ENTREGADO' | 'CANCELADO';
  comandado_at?: string | null;
  anulado_por?: string | null;
  motivo_anulacion?: string | null;
  autorizado_anulacion_por?: string | null;
}

export interface PosOrdenPago {
  id?: string;
  orden_id?: string;
  numero_pago: number;
  metodo_pago: 'EFECTIVO' | 'DATAFONO' | 'TRANSFERENCIA' | 'CREDITO' | 'CONSUMO_INTERNO';
  monto_aplicado: number;
  monto_recibido: number;
  cambio_devuelto: number;
  propina_monto?: number;
  items_pagados: Array<{
    item_id: string;
    nombre_producto: string;
    cantidad: number;
    subtotal: number;
  }>;
  nota?: string;
}

export interface PosCaja {
  id: string;
  nombre: string;
  es_principal: boolean;
  tipo_terminal?: 'CAJA_COBRO' | 'COMANDERO_SALON';
  device_id?: string | null;
  ip_local?: string;
  ultima_conexion_at?: string | null;
  activa?: boolean;
  vinculada?: boolean;
  turno_abierto?: boolean;
  password_hash?: string;
  impresora_recibos_id?: string | null;
  impresora_comandas_id?: string | null;
  monedero_dispositivo_id?: string | null;
  ticket_visibility_filter?: CashierTicketVisibilityFilter | null;
}

export interface PosOrden {
  id: string;
  consecutivo: string;
  fecha: string;
  caja_id?: string | null;
  caja_nombre: string;
  sesion_caja_id?: string | null;
  comandera_origen_id?: string | null;
  comandera_origen_nombre?: string | null;
  creado_por_usuario?: string | null;
  cajero_nombre: string;
  mesero_nombre: string | null;
  canal_venta: 'SALON_MESA' | 'DOMICILIO' | 'MOSTRADOR_LLEVAR';
  mesa_numero: number | null;
  mesas_unidas?: number[] | null;
  cliente_id?: string | null;
  cliente_nombre: string | null;
  cliente_telefono: string | null;
  cliente_direccion: string | null;
  domiciliario_nombre: string | null;
  costo_domicilio: number;
  estado_domicilio: string | null;
  observaciones?: string | null;
  subtotal_bruto: number;
  descuento: number;
  propina: number;
  gran_total: number;
  metodo_pago: string;
  pago_efectivo: number;
  pago_datafono: number;
  pago_transferencia: number;
  pago_credito?: number;
  comision_tarjeta?: number;
  efectivo_recibido?: number;
  cambio_entregado?: number;
  estado: 'ABIERTA' | 'PRECUENTA' | 'FACTURADA' | 'ANULADA' | 'DEVUELTA';
  estado_cocina?: EstadoCocinaKds;
  cocina_updated_at?: string | null;
  precuenta_impresa_veces: number;
  bloqueada_cobro_por?: string | null;
  bloqueada_cobro_hasta?: string | null;
  origen_pedido?: 'POS_DIRECTO' | 'CRM' | string | null;
  crm_pedido_id?: string | null;
  crm_usuario_nombre?: string | null;
  fecha_entrega_programada?: string | null;
  created_at?: string;
  updated_at?: string | null;
  pagado_at?: string | null;
  closed_at?: string | null;
  cancelado_motivo?: string | null;
  items: PosOrdenItem[];
  pagos_detalle?: PosOrdenPago[];
}

export type EstadoManualMesa = 'OCUPADA_PAGADA' | 'RESERVADA' | 'FUERA_SERVICIO';

export interface PosMesa {
  id: string;
  numero: number;
  nombre: string;
  zona: string;
  capacidad: number;
  estado: 'LIBRE' | 'OCUPADA' | 'PRECUENTA_IMPRESA';
  orden_activa_id: string | null;
  mesero_actual: string | null;
  caja_ocupante?: string | null;
  abierta_at: string | null;
  estado_manual?: EstadoManualMesa | null;
  motivo_estado?: string | null;
  estado_manual_por?: string | null;
  estado_manual_at?: string | null;
  orden_activa?: PosOrden | null;
}

export interface ProductoVenta {
  id: string;
  codigo: string;
  nombre: string;
  categoria: string;
  subcategoria?: string;
  costo_unitario?: number;
  precio_total: number;
  precio_neto: number;
  tarifa_impoconsumo?: number;
  tarifa_iva?: number;
  precio_mayoreo?: number;
  existencia?: number;
  inv_minimo?: number;
  inv_maximo?: number;
  controla_inventario?: boolean;
  insumo_id?: string | null;
  es_compuesto?: boolean;
  es_grupo_menu_dia?: boolean;
  modo_precio?: ModoPrecioGrupo;
  precio_editable_pos?: boolean;
  grupos_compuesto?: PosProductoGrupo[];
  paso_menu_dia?: 'PROTEINA' | 'PRINCIPIO' | 'SOPA' | 'LLEVAR' | null;
  orden_menu_dia?: number;
  recargo_menu_dia?: number;
  producto_ref_id?: string | null;
  requiere_comanda?: boolean;
}

export interface PosCategoria {
  id: string;
  nombre: string;
  es_inventariable: boolean;
  requiere_comanda?: boolean;
  orden?: number;
  activa?: boolean;
}

export interface PosZona {
  id: string;
  nombre: string;
  orden?: number;
}

export interface PosCliente {
  id: string;
  nombre: string;
  telefono: string;
  telefono_normalizado?: string | null;
  direccion?: string;
  barrio?: string;
  notas?: string;
  activo?: boolean;
  etiqueta?: string;
  total_pedidos?: number;
  total_comprado?: number;
  ultima_compra_at?: string | null;
  updated_at?: string | null;
}

export interface InventarioMovimiento {
  id: string;
  fecha: string;
  producto_id: string;
  codigo_producto: string | null;
  nombre_producto: string;
  tipo: 'ENTRADA' | 'AJUSTE' | 'VENTA' | 'DEVOLUCION';
  cantidad_delta: number;
  existencia_anterior: number;
  existencia_nueva: number;
  motivo: string | null;
  usuario: string | null;
  created_at: string;
}

export interface SesionCaja {
  id: string;
  fecha?: string;
  caja_nombre: string;
  sesion_caja_id?: string | null;
  cajero_nombre: string;
  usuario_username?: string;
  numero_turno: number;
  base_inicial?: number;
  efectivo_inicial?: number;
  hora_apertura?: string;
  hora_cierre?: string | null;
  duracion_minutos?: number | null;
  estado: string;
}

export interface EventoTurno {
  id: string;
  tipo_alerta: string;
  nivel_riesgo: 'BAJO' | 'MEDIO' | 'ALTO' | 'CRITICO';
  caja_nombre: string;
  usuario_cajero: string;
  orden_consecutivo: string | null;
  mesa_numero: number | null;
  valor_afectado: number;
  descripcion: string;
  estado_revision?: string | null;
  motivo_codigo?: string | null;
  motivo?: string | null;
  hora?: string | null;
  items_anulados?: string | null;
  modo_autorizacion?: string | null;
  created_at: string;
}

export interface AbonoCreditoPago {
  metodo_pago: 'EFECTIVO' | 'DATAFONO' | 'TRANSFERENCIA';
  monto: number;
  monto_recibido?: number;
  cambio_devuelto?: number;
}

export interface CreditoMovimiento {
  id: string;
  fecha: string;
  cliente_id?: string | null;
  cliente_nombre: string;
  cliente_telefono: string | null;
  tipo: 'CARGO_CREDITO' | 'ABONO' | 'REVERSO_ABONO';
  orden_id?: string | null;
  orden_consecutivo: string | null;
  monto: number;
  metodo_pago: string;
  caja_nombre?: string | null;
  sesion_caja_id?: string | null;
  cajero_nombre?: string | null;
  idempotency_key?: string | null;
  observaciones: string | null;
  created_at: string;
}

export interface ClienteCreditoResumen {
  cliente_id?: string | null;
  cliente_nombre: string;
  cliente_telefono: string;
  total_cargos: number;
  total_abonos: number;
  saldo: number;
  movimientos: CreditoMovimiento[];
}

export interface DevolucionDia {
  id: string;
  fecha: string;
  orden_id: string;
  orden_consecutivo: string;
  caja_nombre?: string | null;
  sesion_caja_id?: string | null;
  item_id?: string | null;
  nombre_producto: string;
  cantidad_devuelta: number;
  valor_devuelto: number;
  metodo_reembolso: string;
  motivo: string | null;
  afecta_costo?: boolean;
  created_at: string;
}

export interface SalidaCajaItemDetalle {
  concepto: string;
  insumo_id?: string | null;
  cantidad: number;
  unidad_medida: string;
  valor_unitario: number;
  subtotal: number;
  presentacion_compra?: string | null;
  unidades_por_presentacion?: number;
}

export interface CatalogoInsumoPos {
  id: string;
  codigo?: string | null;
  nombre: string;
  nombre_normalizado?: string | null;
  categoria?: string | null;
  categoria_contable_id?: string | null;
  subcategoria_id?: string | null;
  subcategoria_concepto?: string | null;
  unidad_medida?: string | null;
  medida_sistema?: string | null;
  presentacion_compra?: string | null;
  unidades_por_presentacion?: number | null;
  tipo_control_inventario?: string | null;
  costo_unitario_base?: number | null;
  costo_unitario_kg?: number | null;
  ultimo_costo_compra?: number | null;
  activo?: boolean;
}

export interface ContabilidadCategoriaPos {
  id: string;
  nombre: string;
  grupo_contable?: string | null;
  cuenta_puc_codigo?: string | null;
  activa?: boolean;
  aplica_pos_caja_menor?: boolean;
}

export interface SubcategoriaPosOption {
  subcategoria_id: string;
  subcategoria_nombre: string;
  subcategoria_norm?: string;
  display_label?: string;
  activa?: boolean;
  visible_en_pos?: boolean;
  grupo_pos_salida?: string | null;
  categoria_principal_id?: string | null;
  categoria_principal_nombre?: string | null;
  codigo_puc?: string | null;
}

export interface CorteDepartamento {
  categoria: string;
  cantidad: number;
  total: number;
  porcentaje: number;
}

export interface FlujoEfectivoRow {
  hora: string;
  movimiento: string;
  monto: number;
  efectivo_en_caja: number;
}

export interface CierreResumen {
  tipoCierre: string;
  baseInicial: number;
  ventasEfectivo: number;
  ventasDatafono: number;
  ventasTransf: number;
  ventasCredito?: number;
  totalAbonosEfectivo?: number;
  totalAbonosDatafono?: number;
  totalAbonosTransferencia?: number;
  datafonoEsperado?: number;
  transferenciaEsperada?: number;
  totalEntradasEfectivo?: number;
  totalDevolucionesEfectivo?: number;
  totalVendidoPos: number;
  totalSalidasCaja: number;
  efectivoEsperado: number;
  efectivoContado: number;
  diferenciaEfectivo: number;
  datafono_esperado?: number;
  transferencia_esperada?: number;
  diferencia_efectivo?: number;
  diferencia_datafono?: number;
  diferencia_transferencia?: number;
  diferencia_total?: number;
  estado_cuadre?: 'EXACTO' | 'SOBRANTE' | 'FALTANTE';
}

export interface SesionCajaResumenHoy extends SesionCaja {
  efectivo_cierre?: number;
  valor_datafonos?: number;
  valor_otros_medios?: number;
  total_salidas?: number;
  total_salidas_calc?: number;
  diferencia_cuadre?: number;
  tipo_cierre?: string;
  observaciones?: string | null;
  ventas_efectivo?: number;
  ventas_datafono?: number;
  ventas_transferencia?: number;
  ventas_credito?: number;
  total_propinas?: number;
  total_vendido?: number;
  abonos_efectivo?: number;
  abonos_datafono?: number;
  abonos_transferencia?: number;
  entradas_efectivo?: number;
  devoluciones_efectivo?: number;
  efectivo_esperado?: number;
  datafono_esperado?: number;
  transferencia_esperada?: number;
  diferencia_efectivo?: number;
  diferencia_datafono?: number;
  diferencia_transferencia?: number;
  diferencia_total?: number;
  estado_cuadre?: 'EXACTO' | 'SOBRANTE' | 'FALTANTE';
}

export interface ResumenTurnoCaja {
  totalEfectivo: number;
  totalDatafono: number;
  totalTransferencia: number;
  totalCredito?: number;
  totalPropinas: number;
  totalPunto: number;
  totalDomicilios: number;
  cantidadFacturas?: number;
}

export interface ConsolidadoDiaPos {
  totalEfectivo: number;
  totalDatafono: number;
  totalTransferencia: number;
  totalCredito: number;
  totalPropinas: number;
  totalVendido: number;
  totalSalidas: number;
  cantidadFacturas: number;
  corteDepartamentosDia: CorteDepartamento[];
}

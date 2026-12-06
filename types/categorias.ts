export type NaturalezaGerencial =
  | 'COSTO_DIRECTO'
  | 'MANO_DE_OBRA'
  | 'GASTO_OPERATIVO'
  | 'GASTO_FIJO'
  | 'GASTO_ADMINISTRATIVO'
  | 'CUENTA_POR_COBRAR';

export type GrupoPosSalida =
  | 'INSUMOS_COSTOS'
  | 'GASTOS'
  | 'PAGO_TURNO'
  | 'PRESTAMOS_VALES';

export type TipoItemCatalogo = 'INSUMO' | 'SERVICIO_GASTO' | 'MANO_OBRA';

export type MedidaSistema = 'KGS' | 'KGS_Y_UNIDADES' | 'UNIDADES' | 'PAQUETES';

export type PresentacionCompra = 'CAJA' | 'PACA' | 'BULTO' | 'PAQUETE' | 'UNIDAD';

export type TipoControlInventario = 'KARDEX_POS' | 'CONTROL_BODEGA' | 'SOLO_COSTO';

export type KardexTipoMovimiento =
  | 'COMPRA'
  | 'VENTA_POS'
  | 'MERMA'
  | 'DANO_PERDIDA'
  | 'TRASLADO_COCINA'
  | 'AJUSTE_FISICO'
  | 'DEVOLUCION';

export type KardexOrigenModulo =
  | 'FACTURA_PROVEEDOR'
  | 'CAJA_POS'
  | 'VENTA_POS'
  | 'KARDEX_MANUAL'
  | 'COSTEO_COCINA';

export interface KardexMovimiento {
  id: string;
  fecha: string;
  insumo_id: string;
  tipo_movimiento: KardexTipoMovimiento;
  origen_modulo: KardexOrigenModulo;
  presentacion_compra?: string | null;
  cantidad_presentacion?: number | null;
  unidades_por_presentacion: number;
  cantidad_base: number;
  unidad_base: string;
  costo_unitario_base: number;
  costo_total: number;
  stock_anterior: number;
  stock_resultante: number;
  referencia_documento?: string | null;
  referencia_id?: string | null;
  observacion?: string | null;
  usuario_id?: string | null;
  created_at: string;
}

export interface Subcategoria {
  id: string;
  categoria_principal_id: string;
  nombre: string;
  nombre_normalizado: string;
  codigo_puc: string | null;
  visible_en_pos: boolean;
  grupo_pos?: GrupoPosSalida | null;
  grupo_pos_override: GrupoPosSalida | null;
  tipo_control_inventario_sugerido?: TipoControlInventario;
  medida_sistema_sugerida?: MedidaSistema;
  orden_visual: number;
  activa: boolean;
  descripcion: string | null;
  created_at?: string;
  updated_at?: string;
  // Campos enriquecidos opcionales para selectores
  categoria_principal_nombre?: string;
  naturaleza_gerencial?: NaturalezaGerencial;
  grupo_pos_efectivo?: GrupoPosSalida | null;
}

export interface CategoriaPrincipal {
  id: string;
  codigo_slug: string;
  nombre: string;
  naturaleza_gerencial: NaturalezaGerencial;
  codigo_puc: string | null;
  aplica_factura_proveedor: boolean;
  visible_en_pos: boolean;
  grupo_pos: GrupoPosSalida | null;
  categoria_par_caja_id: string | null;
  orden_visual: number;
  activa: boolean;
  descripcion: string | null;
  created_at?: string;
  updated_at?: string;
  subcategorias?: Subcategoria[];
}

export interface InsumoCatalogoNormalizado {
  id: string;
  codigo: string | null;
  nombre: string;
  nombre_normalizado: string;
  categoria: string;
  subcategoria_id: string | null;
  subcategoria_concepto: string | null;
  categoria_principal_id?: string | null;
  categoria_principal_nombre?: string | null;
  tipo_item: TipoItemCatalogo;
  unidad_medida: string;
  tipo_medida: string | null;
  medida_sistema?: MedidaSistema;
  presentacion_compra?: PresentacionCompra;
  unidades_por_presentacion?: number;
  tipo_control_inventario?: TipoControlInventario;
  costo_unitario_base?: number;
  stock_actual_base?: number;
  stock_minimo_base?: number;
  controla_inventario_bodega: boolean;
  es_carne: boolean;
  ultimo_costo_compra: number;
  costo_unitario_kg: number;
  activo: boolean;
}

export interface CompraLineaItemInput {
  insumo_id?: string | null;
  nombre_insumo: string;
  cantidad: number;
  unidad: string;
  costo_unitario: number;
  valor_compra: number;
  presentacion_compra?: PresentacionCompra | null;
  unidades_por_presentacion?: number;
  cantidad_presentacion?: number;
  cantidad_base?: number;
  costo_unitario_base?: number;
  subcategoria_id: string | null;
  categoria_principal_id?: string | null;
  subcategoria_nombre?: string | null;
  categoria_principal_nombre?: string | null;
  observaciones?: string | null;
}

export interface FacturaIAExtraida {
  fecha: string;
  numero_factura?: string | null;
  proveedor: string;
  nit?: string | null;
  observaciones?: string | null;
  items: Array<{
    nombre_insumo: string;
    cantidad: number;
    unidad: string;
    costo_unitario: number;
    valor_compra?: number;
    subcategoria_nombre?: string | null;
    subcategoria_id?: string | null;
    insumo_id?: string | null;
  }>;
}

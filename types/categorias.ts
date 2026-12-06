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

export interface Subcategoria {
  id: string;
  categoria_principal_id: string;
  nombre: string;
  nombre_normalizado: string;
  codigo_puc: string | null;
  visible_en_pos: boolean;
  grupo_pos_override: GrupoPosSalida | null;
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

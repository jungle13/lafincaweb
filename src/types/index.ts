export type TipoMedida = 'KGS' | 'UNIDADES' | 'KGS_Y_UNIDADES' | 'PAQUETES';

export interface InsumoItem {
  insumo_id: number | string;
  codigo?: string;
  insumo: string;
  categoria: string;
  unidad_medida?: string;
  tipo_medida?: TipoMedida;
  es_carne?: boolean;
  bodega_sin_porc_kg: number;
  bodega_porc_und: number;
  bodega_porc_kg: number;
  peso_total_bodega_kg: number;
  cocina_sin_porc_kg: number;
  cocina_porc_und: number;
  cocina_porc_kg: number;
  peso_total_cocina_kg: number;
  peso_total_general_kg: number;
  peso_porc_gramos: number;
  peso_estandar_porcion_kg?: number;
  costo_unitario_kg: number;
  valor_total_general_pesos: number;
  valor_total_bodega_pesos?: number;
  valor_total_cocina_pesos?: number;
  cocina_dia_und?: number;
  cocina_dia_kg?: number;
  costo_cocina_dia?: number;
  traslado_cocina_acumulado_kg?: number;
  traslado_cocina_acumulado_und?: number;
  merma_acumulada_kg: number;
  merma_acumulada_pesos: number;
  estado_stock?: 'OPTIMO' | 'BAJO' | 'AGOTADO';
}

export interface MovimientoItem {
  id?: any;
  tipo_movimiento: 'ENTRADA_COMPRA' | 'PORCIONADO' | 'TRASLADO_COCINA' | 'DEVOLUCION_COCINA' | 'AJUSTE_INVENTARIO' | 'INVENTARIO_INICIAL' | string;
  insumo_id: any;
  insumo_nombre?: string;
  catalogo_insumos?: {
    nombre: string;
    categoria: string;
    tipo_medida?: TipoMedida;
    unidad_medida?: string;
    peso_estandar_porcion_kg?: number;
    costo_unitario_kg?: number;
  };
  fecha?: string;
  fecha_hora?: string;
  fecha_movimiento?: string;
  usuario?: string;
  origen?: string;
  destino?: string;
  proveedor?: string;
  numero_factura?: string;
  cant_sin_porcionar_kg?: number;
  porciones_und?: number;
  peso_porciones_kg?: number;
  merma_kg?: number;
  merma_pesos?: number;
  costo_unitario_kg?: number;
  valor_total_movimiento?: number;
  bodega_sin_porc_anterior_kg?: number;
  bodega_sin_porc_nuevo_kg?: number;
  bodega_porc_anterior_und?: number;
  bodega_porc_nuevo_und?: number;
  cocina_porc_anterior_und?: number;
  cocina_porc_nuevo_und?: number;
  observaciones?: string;
}

export * from '../../types/categorias';

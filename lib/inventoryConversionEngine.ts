import type {
  MedidaSistema,
  PresentacionCompra,
  TipoControlInventario,
} from '@/types/categorias';

export const MEDIDA_SISTEMA_OPTIONS: Array<{
  value: MedidaSistema;
  label: string;
  baseUnit: string;
  description: string;
}> = [
  {
    value: 'KGS',
    label: 'Solo Kilogramos',
    baseUnit: 'Kg',
    description: 'Verduras, frutas y materia prima controlada únicamente por peso (Kg).',
  },
  {
    value: 'KGS_Y_UNIDADES',
    label: 'Kgs y Unidades',
    baseUnit: 'Kg',
    description: 'Carnes y cortes porcionables (control en Kg y equivalencia por porción).',
  },
  {
    value: 'UNIDADES',
    label: 'Unidades',
    baseUnit: 'Und',
    description: 'Bebidas, porciones fijas y artículos unitarios.',
  },
  {
    value: 'PAQUETES',
    label: 'Bolsa/Paquete',
    baseUnit: 'Paquete',
    description: 'Desechables, empaques, bolsas, granos o insumos en paquete/bulto.',
  },
];

export const PRESENTACION_COMPRA_OPTIONS: Array<{
  value: PresentacionCompra;
  label: string;
}> = [
  { value: 'UNIDAD', label: 'Unidad Base' },
  { value: 'CAJA', label: 'Caja' },
  { value: 'PACA', label: 'Paca' },
  { value: 'BULTO', label: 'Bulto' },
  { value: 'PAQUETE', label: 'Paquete' },
];

export const TIPO_CONTROL_INVENTARIO_OPTIONS: Array<{
  value: TipoControlInventario;
  label: string;
  shortLabel: string;
  description: string;
}> = [
  {
    value: 'KARDEX_POS',
    label: 'Kardex Automático POS (1:1)',
    shortLabel: 'Kardex POS',
    description: 'Suma en compras y descuenta automáticamente 1:1 al vender en POS (ej. bebidas).',
  },
  {
    value: 'CONTROL_BODEGA',
    label: 'Control de Bodega (Manual / Periódico)',
    shortLabel: 'Bodega',
    description: 'Suma en compras y sale por traslados a cocina, mermas o conteo físico (ej. carnes).',
  },
  {
    value: 'SOLO_COSTO',
    label: 'Solo Costo / Gasto (Sin existencias)',
    shortLabel: 'Solo Costo',
    description: 'Actualiza costo e informes sin acumular stock ni escribir en Kardex (ej. cloro, verduras).',
  },
];

export function getDefaultBaseUnitFromMedida(medida?: string | null): string {
  switch (String(medida || '').toUpperCase()) {
    case 'KGS':
    case 'KGS_Y_UNIDADES':
      return 'Kg';
    case 'PAQUETES':
      return 'Paquete';
    case 'UNIDADES':
    default:
      return 'Und';
  }
}

export function normalizeMedidaSistema(raw?: string | null, unidadMedida?: string | null, esCarne?: boolean): MedidaSistema {
  const upper = String(raw || '').toUpperCase().trim();
  if (upper === 'KGS' || upper === 'KGS_Y_UNIDADES' || upper === 'UNIDADES' || upper === 'PAQUETES') {
    return upper;
  }
  const u = String(unidadMedida || '').toLowerCase().trim();
  if (['kg', 'kilo', 'kilogramo', 'kilogramos'].includes(u)) {
    return esCarne ? 'KGS_Y_UNIDADES' : 'KGS';
  }
  if (['paq', 'paquete', 'bolsa', 'bulto', 'atado'].includes(u)) {
    return 'PAQUETES';
  }
  return 'UNIDADES';
}

export function normalizePresentacionCompra(raw?: string | null): PresentacionCompra {
  const upper = String(raw || '').toUpperCase().trim();
  if (upper === 'CAJA' || upper === 'PACA' || upper === 'BULTO' || upper === 'PAQUETE' || upper === 'UNIDAD') {
    return upper;
  }
  return 'UNIDAD';
}

export function normalizeTipoControlInventario(raw?: string | null): TipoControlInventario {
  const upper = String(raw || '').toUpperCase().trim();
  if (upper === 'KARDEX_POS' || upper === 'CONTROL_BODEGA' || upper === 'SOLO_COSTO') {
    return upper;
  }
  return 'SOLO_COSTO';
}

export interface PurchaseConversionInput {
  cantidadPresentacion: number;
  unidadesPorPresentacion: number;
  valorTotalLinea?: number;
  costoPresentacion?: number;
}

export interface PurchaseConversionResult {
  cantidadPresentacion: number;
  unidadesPorPresentacion: number;
  cantidadBase: number;
  valorTotalLinea: number;
  costoUnitarioBase: number;
}

/**
 * Convierte compras en presentación (Caja, Paca, Bulto, Paquete) a unidades base exactas
 * y calcula el costo unitario base real.
 * Ej: 4 Cajas x 12 por $120.000 -> cantidadBase = 48, costoUnitarioBase = 2500.
 */
export function computePurchaseConversion(input: PurchaseConversionInput): PurchaseConversionResult {
  const cantPres = Math.max(0, Number(input.cantidadPresentacion || 0));
  const factor = Math.max(0.0001, Number(input.unidadesPorPresentacion || 1));
  const cantidadBase = Number((cantPres * factor).toFixed(4));

  const valorTotalLinea =
    input.valorTotalLinea !== undefined && input.valorTotalLinea !== null
      ? Math.max(0, Number(input.valorTotalLinea || 0))
      : Math.max(0, Number((cantPres * Number(input.costoPresentacion || 0)).toFixed(2)));

  const costoUnitarioBase =
    cantidadBase > 0 ? Number((valorTotalLinea / cantidadBase).toFixed(2)) : 0;

  return {
    cantidadPresentacion: cantPres,
    unidadesPorPresentacion: factor,
    cantidadBase,
    valorTotalLinea: Math.round(valorTotalLinea * 100) / 100,
    costoUnitarioBase,
  };
}

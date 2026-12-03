export type TipoPersonaDIAN = 'JURIDICA' | 'NATURAL';
export type RegimenTributarioDIAN =
  | 'RESPONSABLE_IVA'
  | 'NO_RESPONSABLE_IVA'
  | 'RESPONSABLE_INC'
  | 'REGIMEN_SIMPLE'
  | 'AUTORRETENEDOR'
  | 'GRAN_CONTRIBUYENTE';

export type TipoDocumentoFiscalCompra = 'FACTURA_ELECTRONICA' | 'DOCUMENTO_SOPORTE' | 'CUENTA_COBRO';
export type ConceptoRetencionCompra = 'NINGUNA' | 'COMPRAS_GENERAL' | 'SERVICIOS' | 'ARRENDAMIENTO' | 'HONORARIOS';

export interface EmpresaTaxProfile {
  tipo_persona: TipoPersonaDIAN;
  regimen_tributario: string;
  es_agente_retenedor: boolean;
  iva_compras_mayor_valor_costo: boolean;
  uvt_vigente: number;
  tarifa_reteica_por_mil: number;
  capital_inicial_patrimonio: number;
}

export interface ProveedorTaxProfile {
  tipo_persona: TipoPersonaDIAN;
  regimen_tributario: RegimenTributarioDIAN;
  declarante_renta: boolean;
  puc_pasivo_default?: string;
}

export const DEFAULT_EMPRESA_TAX_PROFILE: EmpresaTaxProfile = {
  tipo_persona: 'JURIDICA',
  regimen_tributario: 'RESPONSABLE_INC',
  es_agente_retenedor: true,
  iva_compras_mayor_valor_costo: true,
  uvt_vigente: 49799,
  tarifa_reteica_por_mil: 6.9,
  capital_inicial_patrimonio: 0,
};

/**
 * Calcula el Dígito de Verificación (DV) oficial de un NIT colombiano (Módulo 11 DIAN).
 */
export function computeNitCheckDigit(rawNit: string): string {
  const clean = String(rawNit || '').replace(/\D/g, '');
  if (!clean) return '';
  const primes = [3, 7, 13, 17, 19, 23, 29, 37, 41, 43, 47, 53, 59, 67, 71];
  let sum = 0;
  for (let i = 0; i < clean.length && i < primes.length; i++) {
    const digit = Number(clean[clean.length - 1 - i]);
    sum += digit * primes[i];
  }
  const rem = sum % 11;
  return rem > 1 ? String(11 - rem) : String(rem);
}

export function inferPucFromCategory(categoria: string): { pucCausacion: string; pucPasivo: string } {
  const cat = String(categoria || '').trim();
  if (
    [
      'Carnes y Proteínas',
      'Verduras y Frutas',
      'Granos y Harinas',
      'Bebidas y Licores',
      'Desechables y Empaques',
      'Otros Insumos y Servicios',
    ].includes(cat)
  ) {
    return { pucCausacion: '6140', pucPasivo: '2205' };
  }
  if (cat === 'Gastos Arrendamientos') return { pucCausacion: '5120', pucPasivo: '2335' };
  if (cat === 'Gastos Servicios Públicos' || cat === 'Gastos GIT Organizacional') {
    return { pucCausacion: '5135', pucPasivo: '2335' };
  }
  if (cat === 'Gastos Mantenimiento') return { pucCausacion: '5145', pucPasivo: '2335' };
  if (cat === 'Gastos Nómina') return { pucCausacion: '5105', pucPasivo: '2335' };
  if (cat === 'Gastos Generales') return { pucCausacion: '5195', pucPasivo: '2335' };
  return { pucCausacion: '6140', pucPasivo: '2205' };
}

export function suggestPurchaseTaxesAndWithholdings(params: {
  subtotalBase: number;
  valorIva?: number;
  valorInc?: number;
  descuentoNc?: number;
  concepto: ConceptoRetencionCompra;
  empresa?: Partial<EmpresaTaxProfile>;
  proveedor?: Partial<ProveedorTaxProfile>;
}) {
  const emp: EmpresaTaxProfile = { ...DEFAULT_EMPRESA_TAX_PROFILE, ...(params.empresa || {}) };
  const prov: ProveedorTaxProfile = {
    tipo_persona: params.proveedor?.tipo_persona || 'JURIDICA',
    regimen_tributario: params.proveedor?.regimen_tributario || 'RESPONSABLE_IVA',
    declarante_renta: params.proveedor?.declarante_renta ?? true,
    puc_pasivo_default: params.proveedor?.puc_pasivo_default,
  };

  const subtotal = Math.max(0, Number(params.subtotalBase || 0));
  const iva = Math.max(0, Number(params.valorIva || 0));
  const inc = Math.max(0, Number(params.valorInc || 0));
  const desc = Math.max(0, Number(params.descuentoNc || 0));
  const baseGravable = Math.max(0, subtotal - desc);

  const tipoDocumento: TipoDocumentoFiscalCompra =
    prov.regimen_tributario === 'NO_RESPONSABLE_IVA' ? 'DOCUMENTO_SOPORTE' : 'FACTURA_ELECTRONICA';

  let retefuentePct = 0;
  let reteicaPct = 0;
  let motivoExencion: string | null = null;

  const isExemptFromRetefuente =
    !emp.es_agente_retenedor ||
    prov.regimen_tributario === 'REGIMEN_SIMPLE' ||
    prov.regimen_tributario === 'AUTORRETENEDOR' ||
    prov.regimen_tributario === 'GRAN_CONTRIBUYENTE';

  if (!emp.es_agente_retenedor) {
    motivoExencion = 'La empresa no está configurada como Agente Retenedor.';
  } else if (prov.regimen_tributario === 'REGIMEN_SIMPLE') {
    motivoExencion = 'Proveedor en Régimen Simple (RST): exento de Retefuente Renta (Art. 911 ET).';
  } else if (prov.regimen_tributario === 'AUTORRETENEDOR' || prov.regimen_tributario === 'GRAN_CONTRIBUYENTE') {
    motivoExencion = 'Proveedor Autorretenedor / Gran Contribuyente: no se practica Retefuente.';
  }

  if (!isExemptFromRetefuente && params.concepto !== 'NINGUNA') {
    const uvt = Math.max(1, Number(emp.uvt_vigente || 49799));
    if (params.concepto === 'COMPRAS_GENERAL' && baseGravable >= 27 * uvt) {
      retefuentePct = prov.declarante_renta || prov.tipo_persona === 'JURIDICA' ? 2.5 : 3.5;
      reteicaPct = Number(emp.tarifa_reteica_por_mil || 0);
    } else if (params.concepto === 'SERVICIOS' && baseGravable >= 4 * uvt) {
      retefuentePct = prov.declarante_renta || prov.tipo_persona === 'JURIDICA' ? 4 : 6;
      reteicaPct = Number(emp.tarifa_reteica_por_mil || 0);
    } else if (params.concepto === 'ARRENDAMIENTO' && baseGravable >= 27 * uvt) {
      retefuentePct = 3.5;
      reteicaPct = Number(emp.tarifa_reteica_por_mil || 0);
    } else if (params.concepto === 'HONORARIOS') {
      retefuentePct = prov.tipo_persona === 'JURIDICA' ? 11 : 10;
      reteicaPct = Number(emp.tarifa_reteica_por_mil || 0);
    }
  }

  const valorRetefuente = Math.round((baseGravable * retefuentePct) / 100);
  const valorReteica = Math.round((baseGravable * reteicaPct) / 1000);
  const totalBrutoConImpuestos = Math.max(0, subtotal + iva + inc - desc);
  const netoPagarProveedor = Math.max(0, totalBrutoConImpuestos - valorRetefuente - valorReteica);

  return {
    tipoDocumento,
    retefuentePct,
    valorRetefuente,
    reteicaPct,
    valorReteica,
    totalBrutoConImpuestos,
    netoPagarProveedor,
    motivoExencion,
  };
}

export function computePosProductTaxBreakdown(
  precioTotal: number,
  tratamiento: 'IMPOCONSUMO_8' | 'IVA_19' | 'IVA_5' | 'EXCLUIDO_0'
) {
  const total = Math.max(0, Math.round(Number(precioTotal || 0)));
  if (tratamiento === 'IMPOCONSUMO_8') {
    const base = Math.round(total / 1.08);
    return {
      precio_neto: base,
      tarifa_impoconsumo: 8,
      impoconsumo: total - base,
      tarifa_iva: 0,
      iva: 0,
      puc_impuesto: '2495',
    };
  }
  if (tratamiento === 'IVA_19' || tratamiento === 'IVA_5') {
    const rate = tratamiento === 'IVA_19' ? 19 : 5;
    const base = Math.round(total / (1 + rate / 100));
    return {
      precio_neto: base,
      tarifa_impoconsumo: 0,
      impoconsumo: 0,
      tarifa_iva: rate,
      iva: total - base,
      puc_impuesto: '2408',
    };
  }
  return {
    precio_neto: total,
    tarifa_impoconsumo: 0,
    impoconsumo: 0,
    tarifa_iva: 0,
    iva: 0,
    puc_impuesto: null,
  };
}

export interface CajaMenorTipoContable {
  id:
    | 'INSUMO_COCINA'
    | 'MATERIAL_RESTAURANTE'
    | 'MANTENIMIENTO_EQUIPO'
    | 'TURNO_COCINA'
    | 'TURNO_SALON_OPERACION'
    | 'PRESTAMO_EMPLEADO'
    | 'PRESTAMO_ADMIN_SOCIO'
    | 'ABONO_FACTURA_PROVEEDOR';
  label: string;
  clasificacionDb: 'Costo / Insumo' | 'Gasto Operativo' | 'Turno / Nómina' | 'Préstamo / Anticipo';
  pucDebito: string;
  pucCredito: '1105';
  terceroTipo: 'PROVEEDOR' | 'EMPLEADO' | 'SOCIO_ADMIN';
  afectaPyG: boolean;
  ayuda: string;
}

export const CAJA_MENOR_TIPOS_CONTABLES: CajaMenorTipoContable[] = [
  {
    id: 'INSUMO_COCINA',
    label: 'Insumos de Cocina y Bebidas (Costo)',
    clasificacionDb: 'Costo / Insumo',
    pucDebito: '6140',
    pucCredito: '1105',
    terceroTipo: 'PROVEEDOR',
    afectaPyG: true,
    ayuda: 'Carnes, verduras, granos, bebidas y empaques de comida.',
  },
  {
    id: 'MATERIAL_RESTAURANTE',
    label: 'Materiales Restaurante No-Cocina (Gasto)',
    clasificacionDb: 'Gasto Operativo',
    pucDebito: '5195',
    pucCredito: '1105',
    terceroTipo: 'PROVEEDOR',
    afectaPyG: true,
    ayuda: 'Aseo, papelería, bombillos, bolsas basura y elementos de salón.',
  },
  {
    id: 'MANTENIMIENTO_EQUIPO',
    label: 'Mantenimiento y Reparaciones (Gasto)',
    clasificacionDb: 'Gasto Operativo',
    pucDebito: '5145',
    pucCredito: '1105',
    terceroTipo: 'PROVEEDOR',
    afectaPyG: true,
    ayuda: 'Arreglos de equipos, ferretería y reparaciones locativas.',
  },
  {
    id: 'TURNO_COCINA',
    label: 'Pago de Turno Cocina / Parrilla (Costo MOD)',
    clasificacionDb: 'Turno / Nómina',
    pucDebito: '7205',
    pucCredito: '1105',
    terceroTipo: 'EMPLEADO',
    afectaPyG: true,
    ayuda: 'Mano de obra directa de cocina y parrilla.',
  },
  {
    id: 'TURNO_SALON_OPERACION',
    label: 'Pago de Turno Salón / Caja / Domicilio (Gasto)',
    clasificacionDb: 'Turno / Nómina',
    pucDebito: '5205',
    pucCredito: '1105',
    terceroTipo: 'EMPLEADO',
    afectaPyG: true,
    ayuda: 'Turnos de meseros, cajeros, domiciliarios y vigilancia.',
  },
  {
    id: 'PRESTAMO_EMPLEADO',
    label: 'Préstamo / Vale a Empleado (CxC Trabajadores)',
    clasificacionDb: 'Préstamo / Anticipo',
    pucDebito: '1365',
    pucCredito: '1105',
    terceroTipo: 'EMPLEADO',
    afectaPyG: false,
    ayuda: 'Sale de caja y queda como Cuenta por Cobrar al empleado (no es gasto).',
  },
  {
    id: 'PRESTAMO_ADMIN_SOCIO',
    label: 'Préstamo / Anticipo a Administrador o Socio (CxC)',
    clasificacionDb: 'Préstamo / Anticipo',
    pucDebito: '1325',
    pucCredito: '1105',
    terceroTipo: 'SOCIO_ADMIN',
    afectaPyG: false,
    ayuda: 'Sale de caja y queda en CxC Socios/Administradores en el Balance.',
  },
  {
    id: 'ABONO_FACTURA_PROVEEDOR',
    label: 'Abono / Pago de Factura Proveedor (CxP)',
    clasificacionDb: 'Gasto Operativo',
    pucDebito: '2205',
    pucCredito: '1105',
    terceroTipo: 'PROVEEDOR',
    afectaPyG: false,
    ayuda: 'Genera Comprobante de Egreso y reduce CxP sin duplicar el costo.',
  },
];

export interface ImpoconsumoItemInput {
  subtotal: number;
  tarifaImpoconsumo?: number | null;
  devuelto?: boolean;
}

export interface ImpoconsumoBreakdown {
  totalGravado8: number;
  baseGravable8: number;
  impoconsumo8: number;
  excluido0: number;
  propina0: number;
  totalConsumoConImpuesto: number;
  totalFinal: number;
}

/**
 * Calcula la discriminación DIAN de Impoconsumo (8% incluido en precio al público)
 * vs alimentos excluidos sin preparación (0% Art. 512-9 E.T.) y propina voluntaria (0%).
 */
export function calcularDiscriminacionImpoconsumo(params: {
  items: ImpoconsumoItemInput[];
  descuento?: number;
  costoDomicilio?: number;
  propina?: number;
}): ImpoconsumoBreakdown {
  let brutoGravado8 = 0;
  let brutoExcluido0 = 0;

  for (const it of params.items) {
    if (it.devuelto) continue;
    const sub = Math.max(0, Math.round(Number(it.subtotal || 0)));
    const tarifa = it.tarifaImpoconsumo === 0 ? 0 : 8;
    if (tarifa === 0) {
      brutoExcluido0 += sub;
    } else {
      brutoGravado8 += sub;
    }
  }

  // El domicilio propio del servicio de restaurante hace parte de la base gravada del 8%
  const domicilio = Math.max(0, Math.round(Number(params.costoDomicilio || 0)));
  brutoGravado8 += domicilio;

  const descuento = Math.max(0, Math.round(Number(params.descuento || 0)));
  const totalBruto = brutoGravado8 + brutoExcluido0;

  let netoGravado8 = brutoGravado8;
  let netoExcluido0 = brutoExcluido0;

  if (descuento > 0 && totalBruto > 0) {
    const descGravado = Math.min(brutoGravado8, Math.round((descuento * brutoGravado8) / totalBruto));
    const descRestante = Math.max(0, descuento - descGravado);
    netoGravado8 = Math.max(0, brutoGravado8 - descGravado);
    netoExcluido0 = Math.max(0, brutoExcluido0 - descRestante);
  }

  const baseGravable8 = Math.round(netoGravado8 / 1.08);
  const impoconsumo8 = Math.max(0, netoGravado8 - baseGravable8);
  const propina0 = Math.max(0, Math.round(Number(params.propina || 0)));
  const totalConsumoConImpuesto = netoGravado8 + netoExcluido0;

  return {
    totalGravado8: netoGravado8,
    baseGravable8,
    impoconsumo8,
    excluido0: netoExcluido0,
    propina0,
    totalConsumoConImpuesto,
    totalFinal: totalConsumoConImpuesto + propina0,
  };
}

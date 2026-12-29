import { NextResponse } from 'next/server';
import { supabase } from '@/lib/supabase';
import { bumpPosCatalogVersion } from '@/lib/posCatalogCache';
import { resolveRegistroHoraLabel } from '@/lib/costeoVoiceEngine';

export const dynamic = 'force-dynamic';

function cleanInsumoDisplayName(raw: string): { cleanName: string; extractedObs: string } {
  if (!raw) return { cleanName: 'Insumo', extractedObs: '' };
  let original = raw.trim();
  let extractedObs = '';

  const parenMatch = original.match(/\((?:Mov|Cocina|Reporte|Soporte|Factura|Cierre|YP|FE|FVE|REM)[\s\S]*?\)/i);
  if (parenMatch) {
    extractedObs = parenMatch[0].replace(/^\(|\)$/g, '').trim();
  }

  let clean = original
    .replace(/\s*\((?:Mov|Cocina|Reporte|Soporte|Factura|Cierre|YP|FE|FVE|REM)[\s\S]*?\)/gi, '')
    .replace(/\s*-\s*\d+(?:[.,]\d+)?\s*(?:kg|kls|kilos|unds|und|unidades|bolsas|bolsa|paq|paquetes|tarros|tarro|porc|porciones)\b[\s\S]*/gi, '')
    .replace(/\s*\[[\s\S]*?\]/g, '')
    .replace(/[\s-]+$/, '')
    .trim();

  return { cleanName: clean || original, extractedObs };
}

function getCanonicalName(rawName: string, catalog: any[]): string {
  const { cleanName } = cleanInsumoDisplayName(rawName);
  const n = cleanName.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
  
  if (n.includes('repollo')) return 'Repollo morado';
  if (n.includes('huevo')) return 'Huevos frescos AA';
  if (n.includes('yuca')) return 'Yuca';
  if (n.includes('platano') && n.includes('maduro')) return 'Plátano maduro';
  if (n.includes('platano') && n.includes('verde')) return 'Plátano verde';
  if (n.includes('leche') && !n.includes('mazamorra')) return 'Leche entera institucional';
  if (n.includes('mazamorra')) return 'Mazamorra con leche / Maíz peto';
  if (n.includes('chonto')) return 'Tomate chonto';
  if (n.includes('cabezona')) return 'Cebolla cabezona';
  if (n.includes('cebolla larga') || n.includes('junca')) return 'Cebolla larga';
  if (n.includes('batavia')) return 'Lechuga Batavia';
  if (n.includes('pimenton')) return 'Pimentón rojo';
  if (n.includes('zanahoria')) return 'Zanahoria';
  if ((n.includes('limon') || n.includes('lima')) && !n.includes('polvo') && !n.includes('jabon') && !n.includes('zumo') && !n.includes('limonada') && !n.includes('aromatica')) return 'Limón Tahití';
  if (n.includes('chicharron') || n.includes('tocino')) return 'Tocino / Chicharrón cocina';
  if (n.includes('chorizo paisa')) return 'Chorizo Paisa tradicional';
  if (n.includes('chorizo de pollo') || n.includes('chorizo pollo')) return 'Chorizo de pollo';
  if (n.includes('chorizo grande') || n.includes('choricerdo')) return 'Chorizo grande / Choricerdo';
  if (n.includes('rellena') || n.includes('morcilla')) return 'Rellena / Morcilla tradicional';
  if (n.includes('ahumada')) return 'Costilla ahumada de cerdo';
  if (n.includes('san luis')) return 'Costilla San Luis cerdo';
  if (n.includes('lengua')) return 'Lengua de res';
  if (n.includes('baby')) return 'Baby beef (Lomo viche)';
  if (n.includes('churrasco') || n.includes('caracho')) return 'Lomo de caracho (Churrasco)';
  if (n.includes('punta de anca')) return 'Punta de anca res';
  if (n.includes('sobrebarriga')) return 'Sobrebarriga delgada';
  if (n.includes('trucha')) return 'Trucha arcoíris entera';
  if (n.includes('tilapia')) return 'Tilapia roja fresca entera';
  if (n.includes('salmon')) return 'Salmón premium (Filete)';
  if (n.includes('camaron')) return 'Camarón precocido de cultivo';
  if (n.includes('marisco')) return 'Mix de mariscos surtido';
  if (n.includes('francesa')) return 'Papas a la francesa';
  if (n.includes('tamal') && !n.includes('pollo')) return 'Tamales elaborados tradicionales';
  if ((n.includes('pollo') || n.includes('gallina')) && !n.includes('repollo')) {
    if (n.includes('filete') || n.includes('pechuga')) return 'Filete de pechuga pollo';
    return 'Pollo entero / Presas (Sancocho/Tamal)';
  }
  if (n.includes('servilleta')) return 'Servilletas dispensador 1 a 1';
  if (n.includes('toalla')) return 'Toalla de mano Z Natural';
  if (n.includes('vaso') && n.includes('9')) return 'Vaso plástico 9 oz';
  if (n.includes('vaso') && n.includes('12')) return 'Vaso plástico Tami 12 oz';
  if (n.includes('sopero') && n.includes('8')) return 'Contenedor térmico sopero 8 oz';
  if (n.includes('sopero') && n.includes('16')) return 'Contenedor térmico sopero 16 oz';
  if (n.includes('arroz')) return 'Arroz blanco institucional';
  if (n.includes('alguacil')) return 'Pescado Alguacil';
  if (n.includes('asar')) return 'Carne asada / Res para asar';

  const direct = catalog.find((c: any) => c.nombre.toLowerCase() === n || cleanName.toLowerCase() === c.nombre.toLowerCase());
  if (direct) return direct.nombre;

  return cleanName;
}

function normPlain(str: string): string {
  return String(str || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim();
}

function isUnitOnlyInsumo(name: string): boolean {
  const n = normPlain(name);
  if (n.includes('chorizo') || n.includes('choricerdo')) return true;
  if (n.includes('huevo')) return true;
  if (n.includes('pernil')) return true;
  if (n.includes('tamal') && !n.includes('hoja') && !n.includes('masa')) return true;
  return false;
}

function isLecheInsumo(name: string): boolean {
  const n = normPlain(name);
  return n.includes('leche') && !n.includes('crema') && !n.includes('coco') && !n.includes('mazamorra');
}

function findCatalogForReg(reg: any, canonicalName: string, catalog: any[]): any {
  if (reg.insumo_id) {
    const byId = catalog.find((c: any) => c.id === reg.insumo_id);
    if (byId) return byId;
  }
  const cNorm = normPlain(canonicalName);
  const exact = catalog.find((c: any) => normPlain(c.nombre) === cNorm);
  if (exact) return exact;
  return catalog.find((c: any) => cNorm.includes(normPlain(c.nombre)) || normPlain(c.nombre).includes(cNorm)) || null;
}

function normalizeRegMeasurement(reg: any, canonicalName: string, catItem: any): {
  qty: number;
  unit: string;
  unitPrice: number;
  total: number;
  equivNote?: string;
} {
  const rawQty = Number(reg.cantidad || 0);
  const rawUnit = String(reg.unidad || catItem?.unidad_medida || 'Kg').trim();
  const rawPrice = Number(reg.costo_unitario || catItem?.costo_unitario_kg || 0);
  const total = Number(reg.valor_total || Math.round(rawQty * rawPrice));
  const n = normPlain(canonicalName || reg.nombre_insumo);
  const obsStr = String(reg.observaciones || '');
  const equivMatch = obsStr.match(/Equiv\.\s*([\d.,]+\s*[A-Za-z]+)/i);
  let equivNote = equivMatch ? equivMatch[1].trim() : undefined;

  if (isUnitOnlyInsumo(n)) {
    const uNorm = normPlain(rawUnit);
    // Si un registro histórico de pernil vino en Kg con precio por Kg, respetarlo para no alterar cantidades
    if (n.includes('pernil') && uNorm === 'kg') {
      return { qty: rawQty, unit: 'Kg', unitPrice: Math.round(rawPrice), total, equivNote };
    }
    return { qty: rawQty, unit: 'Und', unitPrice: Math.round(rawPrice), total, equivNote };
  }

  if (isLecheInsumo(n)) {
    return { qty: rawQty, unit: 'Bolsa', unitPrice: Math.round(rawPrice), total, equivNote };
  }

  // Carnes/proteínas por peso: garantizar Kg y precio unitario por Kg
  const isWeightMeat =
    Boolean(catItem?.es_carne) ||
    catItem?.unidad_medida === 'Kg' ||
    n.includes('lomo') ||
    n.includes('carne') ||
    n.includes('sobrebarriga') ||
    n.includes('punta de anca') ||
    n.includes('baby beef') ||
    n.includes('churrasco') ||
    n.includes('costilla') ||
    n.includes('lengua') ||
    n.includes('callo') ||
    n.includes('tocino') ||
    n.includes('chicharron') ||
    n.includes('filete') ||
    n.includes('gallina') ||
    n.includes('trucha') ||
    n.includes('tilapia') ||
    n.includes('salmon') ||
    n.includes('camaron') ||
    n.includes('marisco');

  const uNorm = normPlain(rawUnit);
  const isUnitInput = ['und', 'unidad', 'unidades', 'porc', 'porcion', 'porciones', 'presa', 'presas'].includes(uNorm);

  if (isWeightMeat && isUnitInput && rawQty > 0 && reg.tipo !== 'CONSUMO') {
    const gramMatch = String(reg.nombre_insumo || '').match(/(\d+(?:[.,]\d+)?)\s*(?:g|gr|grs|gramos)\b/i);
    let pesoPorUnd = gramMatch ? parseFloat(gramMatch[1].replace(',', '.')) / 1000 : 0;
    if (!pesoPorUnd && Number(catItem?.peso_estandar_porcion_kg) > 0) {
      pesoPorUnd = Number(catItem.peso_estandar_porcion_kg);
    }
    if (!pesoPorUnd) pesoPorUnd = 0.35;

    const qtyKg = Number((rawQty * pesoPorUnd).toFixed(2));
    const unitPriceKg = qtyKg > 0 && total > 0 ? Math.round(total / qtyKg) : Math.round(Number(catItem?.costo_unitario_kg || rawPrice));
    if (!equivNote) equivNote = `${rawQty} ${rawUnit}`;
    return { qty: qtyKg, unit: 'Kg', unitPrice: unitPriceKg, total, equivNote };
  }

  return { qty: rawQty, unit: rawUnit, unitPrice: Math.round(rawPrice), total, equivNote };
}

function getInvoiceAliasKeywords(name: string): string[] {
  const n = normPlain(name);
  if (n.includes('trucha')) return ['trucha'];
  if (n.includes('tilapia')) return ['tilapia'];
  if (n.includes('salmon')) return ['salmon'];
  if (n.includes('camaron')) return ['camaron'];
  if (n.includes('marisco')) return ['marisco'];
  if (n.includes('sobrebarriga')) return ['sobrebarriga'];
  if (n.includes('punta de anca')) return ['punta de anca'];
  if (n.includes('baby beef') || n.includes('lomo viche')) return ['baby beef', 'lomo viche'];
  if (n.includes('caracho') || n.includes('churrasco')) return ['caracho', 'churrasco'];
  if (n.includes('lomo de cerdo')) return ['lomo de cerdo'];
  if (n.includes('costilla ahumada')) return ['costilla ahumada'];
  if (n.includes('san luis')) return ['san luis'];
  if (n.includes('costilla de res')) return ['costilla de res'];
  if (n.includes('costilla de cerdo')) return ['costilla de cerdo'];
  if (n.includes('lengua')) return ['lengua'];
  if (n.includes('callo')) return ['callo'];
  if (n.includes('tocino') || n.includes('chicharron')) return ['tocino', 'tocineta', 'chicharron'];
  if (n.includes('asar')) return ['asar', 'asada'];
  if (n.includes('filete') && n.includes('pollo')) return ['filete', 'pechuga'];
  if (n.includes('pernil')) return ['pernil'];
  if (n.includes('chorizo paisa')) return ['chorizo paisa'];
  if (n.includes('chorizo grande') || n.includes('choricerdo')) return ['chorizo grande', 'choricerdo'];
  if (n.includes('chorizo de pollo') || n.includes('chorizo pollo')) return ['chorizo pollo', 'chorizo de pollo'];
  if (n.includes('rellena') || n.includes('morcilla')) return ['rellena', 'morcilla'];
  if (n.includes('huevo')) return ['huevo'];
  if (n.includes('leche') && !n.includes('crema') && !n.includes('coco') && !n.includes('mazamorra')) return ['leche entera', 'leche institucional'];
  if (n.includes('platano')) return ['platano'];
  if (n.includes('tomate chonto')) return ['tomate chonto', 'tomate'];
  if (n.includes('cebolla cabezona')) return ['cabezona'];
  if (n.includes('cebolla larga') || n.includes('junca')) return ['cebolla larga', 'junca'];
  if (n.includes('pimenton')) return ['pimenton'];
  if (n.includes('zanahoria')) return ['zanahoria'];
  if (n.includes('papa amarilla') || n.includes('criolla')) return ['papa amarilla', 'criolla'];
  if (n.includes('papa mambera') || n.includes('capira')) return ['mambera', 'capira', 'papa'];
  if (n.includes('yuca')) return ['yuca'];
  if (n.includes('batavia') || n.includes('lechuga')) return ['batavia', 'lechuga'];
  if (n.includes('repollo')) return ['repollo'];
  if (n.includes('limon') && !n.includes('polvo') && !n.includes('zumo')) return ['limon'];
  if (n.includes('cilantro')) return ['cilantro'];
  if (n.includes('cimarron')) return ['cimarron'];
  if (n.includes('aguacate')) return ['aguacate'];
  if (n.includes('francesa')) return ['francesa'];
  if (n.includes('arroz')) return ['arroz'];
  return [];
}

function findSourceInvoiceForItem(
  canonicalName: string,
  catItem: any,
  sheetDate: string,
  targetUnit: string,
  invoicesDesc: any[]
) {
  if (!invoicesDesc || invoicesDesc.length === 0) return null;
  const rName = normPlain(canonicalName);
  const candidates = invoicesDesc.filter((inv: any) => inv.fecha <= sheetDate);

  let match: any = null;
  if (catItem?.id) {
    match = candidates.find((inv: any) => inv.insumo_id === catItem.id) || null;
  }
  if (!match) {
    match = candidates.find((inv: any) => normPlain(inv.nombre_insumo) === rName) || null;
  }
  if (!match) {
    match = candidates.find((inv: any) => {
      const inName = normPlain(inv.nombre_insumo);
      return (inName.length >= 5 && rName.includes(inName)) || (rName.length >= 5 && inName.includes(rName));
    }) || null;
  }
  if (!match) {
    const aliases = getInvoiceAliasKeywords(canonicalName);
    if (aliases.length > 0) {
      match = candidates.find((inv: any) => {
        const inName = normPlain(`${inv.nombre_insumo || ''} ${inv.detalle || ''}`);
        return aliases.some((kw) => inName.includes(kw));
      }) || null;
    }
  }

  if (!match) return null;

  let cu = Number(match.costo_unitario_kg || match.costo_unitario || 0);
  const invUnit = normPlain(match.unidad || '');
  const tgtUnit = normPlain(targetUnit);
  const det = normPlain(`${match.nombre_insumo || ''} ${match.detalle || ''}`);
  if ((tgtUnit === 'und' || invUnit.includes('caja') || invUnit.includes('paca') || det.includes('x 24') || det.includes('x24')) && (invUnit.includes('caja') || invUnit.includes('paca') || det.includes('24 und') || det.includes('x 24') || det.includes('x24')) && cu > 20000) {
    cu = Math.round(cu / 24);
  } else if ((det.includes('x 12') || det.includes('x12') || det.includes('12 und')) && cu > 12000) {
    cu = Math.round(cu / 12);
  } else if ((det.includes('x 30') || det.includes('x30') || det.includes('panal')) && cu > 8000) {
    cu = Math.round(cu / 30);
  } else if (tgtUnit === 'kg' && (invUnit.includes('bulto') || det.includes('bulto')) && cu > 30000) {
    cu = Math.round(cu / 50);
  }

  return {
    numeroFactura: String(match.numero_factura || 'S/N'),
    fecha: String(match.fecha || ''),
    proveedor: String(match.proveedor || 'Proveedor'),
    costoUnitario: Math.round(cu),
    unidad: targetUnit || String(match.unidad || 'Kg'),
  };
}

function resolveStandardCategory(rawCat: string, rawName: string): string {
  const cat = (rawCat || '').toLowerCase();
  const name = (rawName || '').toLowerCase();

  // 1. Verduras e Insumos prioritarias (evita que 'hit' en tahití o 'agua' en aguacate desvíen verduras)
  if (
    cat.includes('verdura') || cat.includes('fruver') || cat.includes('hortaliza') || cat.includes('fruta') ||
    name.includes('limon') || name.includes('tahiti') || name.includes('aguacate') ||
    name.includes('tomate') || name.includes('cebolla') || name.includes('papa') ||
    name.includes('platano') || name.includes('yuca') || name.includes('zanahoria') ||
    name.includes('cilantro') || name.includes('habichuela') || name.includes('arveja') ||
    name.includes('pimenton') || name.includes('lechuga') || name.includes('repollo') ||
    name.includes('champiñon') || name.includes('ahuyama') || name.includes('calabacin') ||
    name.includes('pepino') || name.includes('espinaca') || name.includes('apio') ||
    name.includes('guasca') || name.includes('perejil') || name.includes('hierbabuena') ||
    name.includes('mazorca') || name.includes('choclo')
  ) {
    if (!name.includes('limonada') && !cat.includes('bebida') && !cat.includes('licor')) {
      return 'Verduras e Insumos';
    }
  }

  // 2. Carnes y Proteínas
  if (
    cat.includes('carne') || cat.includes('prote') || cat.includes('pollo') ||
    cat.includes('pescado') || cat.includes('cerdo') || cat.includes('embutido') ||
    cat.includes('res') || cat.includes('marisco') ||
    name.includes('carne') || name.includes('pechuga') || name.includes('pollo') ||
    name.includes('costilla') || name.includes('tocino') || name.includes('chicharron') ||
    name.includes('chorizo') || name.includes('morcilla') || name.includes('trucha') ||
    name.includes('tilapia') || name.includes('salmon') || name.includes('sobrebarriga') ||
    name.includes('churrasco') || name.includes('punta de anca') || name.includes('baby') ||
    name.includes('albondig') || name.includes('albóndig')
  ) {
    return 'Carnes y Proteínas';
  }

  // 3. Bebidas y Licores
  if (
    cat.includes('bebida') || cat.includes('licor') || cat.includes('cerveza') || cat.includes('gaseosa') ||
    name.includes('cerveza') || name.includes('gaseosa') ||
    (name.includes('hit') && !name.includes('tahiti')) ||
    name.includes('gatorade') || name.includes('red bull') || name.includes('vive 100') ||
    name.includes('postobon') || name.includes('coca-cola') || name.includes('coca cola') ||
    (name.includes('coca') && !name.includes('cocad')) ||
    name.includes('cristal') || name.includes('aguardiente') ||
    (name.includes('ron ') && !name.includes('chicharron') && !name.includes('camaron')) || name.startsWith('ron ') ||
    name.includes('whisky') || name.includes('whiskey') || name.includes('tequila') || name.includes('vodka') ||
    name.includes('vino') || name.includes('soda') || name.includes('bretaña') ||
    name.includes('speed') || name.includes('monster') || name.includes('malta') || name.includes('pony') ||
    (name.includes('agua') && !name.includes('aguacate') && !name.includes('aguapanela') && !name.includes('aguamadre')) ||
    (name.includes('jugo') && !name.includes('carne') && !name.includes('pollo'))
  ) {
    return 'Bebidas';
  }

  // 4. Aseo y Limpieza (separada de Verduras y de Desechables)
  if (
    cat.includes('aseo') || cat.includes('limpieza') ||
    name.includes('papel higi') || name.includes('pato tanque') ||
    name.includes('sabra') || (name.includes('toalla') && (name.includes('mano') || name.includes(' z'))) ||
    name.includes('jabon') || name.includes('jabón') || name.includes('detergente') ||
    name.includes('cloro') || name.includes('hipoclorito') || name.includes('desinfectante') ||
    name.includes('ambientador') || name.includes('escoba') || name.includes('trapero')
  ) {
    return 'Aseo y Limpieza';
  }

  // 5. Desechables y Empaques
  if (
    cat.includes('desechable') || cat.includes('empaque') ||
    name.includes('vaso') || name.includes('servilleta') || name.includes('contenedor')
  ) {
    return 'Desechables y Empaques';
  }

  // 5. Granos y Abarrotes
  if (
    cat.includes('grano') || cat.includes('abarrote') || cat.includes('lacteo') ||
    cat.includes('lácteo') || cat.includes('huevo') ||
    name.includes('arroz') || name.includes('aceite') || name.includes('frijol') ||
    name.includes('azucar') || name.includes('sal')
  ) {
    return 'Granos y Abarrotes';
  }

  return 'Verduras e Insumos';
}

async function syncCosteoDiarioSummary(targetDate: string, explicitPosSales?: number, explicitTitle?: string) {
  try {
    const { error: rpcErr } = await supabase.rpc('rpc_sync_costeo_diario', {
      p_fecha: targetDate,
      p_pos_sales: explicitPosSales !== undefined ? Number(explicitPosSales) : null,
      p_titulo: explicitTitle || null
    });
    if (rpcErr) throw rpcErr;
  } catch (rpcErr) {
    console.error('Error invoking rpc_sync_costeo_diario:', rpcErr);
  }
}

let cachedCatalog: any[] | null = null;
let cacheCatalogExpiry = 0;
let cachedSheetsResponse: { sheets: any[]; expiry: number } | null = null;

async function getCachedCatalog() {
  const now = Date.now();
  if (cachedCatalog && now < cacheCatalogExpiry) {
    return cachedCatalog;
  }
  const { data } = await supabase
    .from('catalogo_insumos')
    .select('id, codigo, nombre, categoria, unidad_medida, tipo_medida, es_carne, peso_estandar_porcion_kg, costo_unitario_kg, ultima_factura_numero, ultima_factura_fecha, ultima_factura_proveedor');
  cachedCatalog = data || [];
  cacheCatalogExpiry = now + 60000; // Cache 60 segundos
  return cachedCatalog;
}

export async function GET(request: Request) {
  try {
    const { searchParams } = new URL(request.url);
    const dateParam = searchParams.get('fecha');
    const checkPrevFor = searchParams.get('checkPrevCierresFor');

    // Verificación condicional rápida de cierres del día inmediatamente anterior
    if (checkPrevFor) {
      const [y, m, d] = checkPrevFor.split('-').map(Number);
      const prevDt = new Date(Date.UTC(y, m - 1, d));
      prevDt.setUTCDate(prevDt.getUTCDate() - 1);
      const prevDate = prevDt.toISOString().split('T')[0];

      // 1. Comprobar registros_costeo_cocina
      const { data: regRows } = await supabase
        .from('registros_costeo_cocina')
        .select('tipo, cantidad')
        .eq('fecha', prevDate)
        .in('tipo', ['CIERRE', 'BODEGA_CIERRE'])
        .gt('cantidad', 0);

      let cocinaCount = (regRows || []).filter(r => r.tipo === 'CIERRE').length;
      let bodegaCount = (regRows || []).filter(r => r.tipo === 'BODEGA_CIERRE').length;

      // 2. Si no hay en registros_costeo_cocina, verificar conteos_fisicos
      if (cocinaCount === 0 || bodegaCount === 0) {
        const { data: conteos } = await supabase
          .from('conteos_fisicos')
          .select('id, tipo')
          .eq('fecha', prevDate)
          .in('tipo', ['COCINA_CIERRE', 'CIERRE', 'BODEGA_CIERRE', 'CIERRE_BODEGA']);

        if (conteos && conteos.length > 0) {
          for (const c of conteos) {
            const isCocina = c.tipo === 'COCINA_CIERRE' || c.tipo === 'CIERRE';
            const isBodega = c.tipo === 'BODEGA_CIERRE' || c.tipo === 'CIERRE_BODEGA';

            if ((isCocina && cocinaCount === 0) || (isBodega && bodegaCount === 0)) {
              const { count } = await supabase
                .from('conteos_fisicos_detalle')
                .select('*', { count: 'exact', head: true })
                .eq('conteo_id', c.id)
                .gt('cantidad', 0);

              if (isCocina && cocinaCount === 0) cocinaCount = count || 0;
              if (isBodega && bodegaCount === 0) bodegaCount = count || 0;
            }
          }
        }
      }

      return NextResponse.json({
        targetDate: checkPrevFor,
        prevDate,
        hasCocinaCierre: cocinaCount > 0,
        cocinaCierreCount: cocinaCount,
        hasBodegaCierre: bodegaCount > 0,
        bodegaCierreCount: bodegaCount
      });
    }

    // Caché en memoria de corta duración para apertura instantánea (invalidado en cada POST)
    if (!dateParam && !checkPrevFor && cachedSheetsResponse && Date.now() < cachedSheetsResponse.expiry) {
      return NextResponse.json({ sheets: cachedSheetsResponse.sheets });
    }

    // 1. Fetch catalog, headers y primera página de registros en paralelo (CERO escaneo a compras_detalle)
    let headerQuery = supabase
      .from('costeo_diario')
      .select('*')
      .order('fecha', { ascending: false });

    if (dateParam) {
      headerQuery = headerQuery.eq('fecha', dateParam);
    }

    let firstPageQuery = supabase
      .from('registros_costeo_cocina')
      .select('*', { count: 'exact' })
      .order('created_at', { ascending: true })
      .range(0, 999);

    if (dateParam) {
      firstPageQuery = firstPageQuery.eq('fecha', dateParam);
    }

    const [catalog, { data: sheetsHeader, error: headerErr }, { data: firstPageRows, count: totalRegsCount, error: firstRegErr }] = await Promise.all([
      getCachedCatalog(),
      headerQuery,
      firstPageQuery
    ]);

    if (headerErr) {
      return NextResponse.json({ error: headerErr.message }, { status: 500 });
    }
    if (firstRegErr) {
      return NextResponse.json({ error: firstRegErr.message }, { status: 500 });
    }

    if (!sheetsHeader || sheetsHeader.length === 0) {
      return NextResponse.json({ sheets: [] });
    }

    // 2. Descargar páginas restantes en paralelo con Promise.all si hay > 1000 registros
    let allRegistros: any[] = firstPageRows || [];
    const totalCount = Number(totalRegsCount || allRegistros.length);
    if (totalCount > 1000) {
      const pagePromises: PromiseLike<any>[] = [];
      for (let offset = 1000; offset < totalCount; offset += 1000) {
        let pq = supabase
          .from('registros_costeo_cocina')
          .select('*')
          .order('created_at', { ascending: true })
          .range(offset, offset + 999);
        if (dateParam) {
          pq = pq.eq('fecha', dateParam);
        }
        pagePromises.push(pq);
      }
      const extraPages = await Promise.all(pagePromises);
      for (const pg of extraPages) {
        if (pg.error) {
          return NextResponse.json({ error: pg.error.message }, { status: 500 });
        }
        if (pg.data && pg.data.length > 0) {
          allRegistros = allRegistros.concat(pg.data);
        }
      }
    }

    // 3. Pre-indexación O(1) por fecha y caché de nombres canónicos
    const regsByDate = new Map<string, any[]>();
    for (const r of allRegistros) {
      const list = regsByDate.get(r.fecha);
      if (list) list.push(r);
      else regsByDate.set(r.fecha, [r]);
    }

    const canonicalCache = new Map<string, { canonicalName: string; catItem: any; resolvedCategory: string }>();

    const standardCategories = [
      { id: 'verduras', name: 'Verduras e Insumos' },
      { id: 'carnes', name: 'Carnes y Proteínas' },
      { id: 'granos', name: 'Granos y Abarrotes' },
      { id: 'bebidas', name: 'Bebidas' },
      { id: 'desechables', name: 'Desechables y Empaques' },
      { id: 'aseo', name: 'Aseo y Limpieza' },
      { id: 'consumos_insumos', name: 'Consumido del Catálogo de Insumos y Carne' },
      { id: 'consumos_productos', name: 'Consumido de Productos para la Venta' }
    ];

    // 4. Build sheets (O(N) directo sin iterar sobre compras_detalle)
    const sheets = sheetsHeader.map((header: any) => {
      const dateStr = header.fecha;
      const dayRegs = regsByDate.get(dateStr) || [];

      const categoryMap = new Map<string, any[]>();
      standardCategories.forEach(std => categoryMap.set(std.name, []));

      dayRegs.forEach((reg: any) => {
        let canonicalName = '';
        let resolvedCategory = '';
        let catItem: any = null;

        if (reg.tipo === 'CONSUMO') {
          canonicalName = reg.nombre_insumo;
          resolvedCategory = (reg.categoria || '').includes('Producto')
            ? 'Consumido de Productos para la Venta'
            : 'Consumido del Catálogo de Insumos y Carne';
          catItem = findCatalogForReg(reg, canonicalName, catalog);
        } else {
          const cacheKey = `${reg.insumo_id || ''}|${reg.nombre_insumo || ''}|${reg.categoria || ''}`;
          let cachedResolved = canonicalCache.get(cacheKey);
          if (!cachedResolved) {
            canonicalName = getCanonicalName(reg.nombre_insumo, catalog);
            catItem = findCatalogForReg(reg, canonicalName, catalog);
            resolvedCategory = resolveStandardCategory(catItem?.categoria || reg.categoria, canonicalName);
            cachedResolved = { canonicalName, catItem, resolvedCategory };
            canonicalCache.set(cacheKey, cachedResolved);
          } else {
            canonicalName = cachedResolved.canonicalName;
            catItem = cachedResolved.catItem;
            resolvedCategory = cachedResolved.resolvedCategory;
          }
        }

        if (!categoryMap.has(resolvedCategory)) {
          categoryMap.set(resolvedCategory, []);
        }

        const itemsInCat = categoryMap.get(resolvedCategory)!;
        let existingItem = itemsInCat.find((it: any) => it.name.toLowerCase() === canonicalName.toLowerCase());

        const normalized = normalizeRegMeasurement(reg, canonicalName, catItem);
        const rawQty = normalized.qty;
        const unitPrice = normalized.unitPrice;
        const total = normalized.total;
        const resolvedUnit = normalized.unit;

        // Map internal tipo to UI view tipo
        let uiTipo: string = 'BODEGA_A_COCINA';
        let uiOrigen: string = 'Bodega General';
        let uiDestino: string = 'Cocina Principal';

        if (reg.tipo === 'APERTURA') {
          uiTipo = 'INVENTARIO_INICIAL_COCINA';
          uiOrigen = 'Inventario Cocina (Amanece)';
          uiDestino = 'Cocina Principal';
        } else if (reg.tipo === 'DEVOLUCION') {
          uiTipo = 'DEVOLUCION_COCINA';
          uiOrigen = 'Cocina Principal';
          uiDestino = 'Bodega General';
        } else if (reg.tipo === 'CIERRE') {
          uiTipo = 'COCINA_CIERRE';
          uiOrigen = 'Cocina Principal';
          uiDestino = 'Inventario Cierre Cocina';
        } else if (reg.tipo === 'BODEGA_APERTURA') {
          uiTipo = 'BODEGA_APERTURA';
          uiOrigen = 'Inventario Bodega';
          uiDestino = 'Bodega General';
        } else if (reg.tipo === 'BODEGA_CIERRE') {
          uiTipo = 'BODEGA_CIERRE';
          uiOrigen = 'Bodega General';
          uiDestino = 'Inventario Cierre Bodega';
        } else if (reg.tipo === 'CONSUMO') {
          uiTipo = 'CONSUMO';
          uiOrigen = 'Cocina Principal';
          uiDestino = 'Consumos';
        } else if (reg.tipo === 'MERMA') {
          uiTipo = 'MERMA';
          uiOrigen = 'Cocina / Bodega';
          uiDestino = 'Merma / Baja (Dañado o Vencido)';
        }

        const itemReg = {
          id: reg.id,
          hora: resolveRegistroHoraLabel(reg.observaciones, reg.created_at),
          createdAtIso: reg.created_at || null,
          usuario: 'Administradora / Cocina',
          tipo: uiTipo,
          origen: uiOrigen,
          destino: uiDestino,
          cantidad: rawQty,
          unidad: resolvedUnit,
          costoUnitario: unitPrice,
          total: total,
          observaciones: reg.observaciones || undefined
        };

        if (existingItem) {
          if (!existingItem.registros) existingItem.registros = [];
          existingItem.registros.push(itemReg);
          if (normalized.equivNote && !existingItem.equivNote) {
            existingItem.equivNote = normalized.equivNote;
          }
          if (reg.tipo === 'TRASLADO' || reg.tipo === 'CONSUMO') {
            existingItem.qty += rawQty;
            existingItem.total += total;
          }
        } else {
          const numFac = reg.factura_origen_numero || catItem?.ultima_factura_numero;
          const sourceInvoice = (reg.tipo === 'CONSUMO' || !numFac)
            ? null
            : {
                numeroFactura: String(numFac),
                fecha: String(reg.factura_origen_fecha || catItem?.ultima_factura_fecha || dateStr),
                proveedor: String(reg.factura_origen_proveedor || catItem?.ultima_factura_proveedor || 'Proveedor'),
                costoUnitario: unitPrice,
                unidad: resolvedUnit,
              };

          itemsInCat.push({
            id: `item-${reg.id}`,
            name: canonicalName,
            qty: (reg.tipo === 'TRASLADO' || reg.tipo === 'CONSUMO') ? rawQty : 0,
            unit: resolvedUnit,
            unitPrice: unitPrice,
            total: (reg.tipo === 'TRASLADO' || reg.tipo === 'CONSUMO') ? total : 0,
            isInitialInventory: reg.tipo === 'APERTURA',
            equivNote: normalized.equivNote,
            sourceInvoice,
            registros: [itemReg]
          });
        }
      });

      // Construct category groups
      const categories = standardCategories.map(std => {
        const items = categoryMap.get(std.name) || [];
        const subtotal = items.reduce((sum: number, it: any) => sum + (Number(it.total) || 0), 0);
        return {
          id: std.id,
          name: std.name,
          subtotal,
          itemsCount: items.length,
          items
        };
      });

      categoryMap.forEach((items, name) => {
        if (!standardCategories.some(s => s.name === name)) {
          const subtotal = items.reduce((sum: number, it: any) => sum + (Number(it.total) || 0), 0);
          const catId = name === 'Consumido de Productos para la Venta'
            ? 'consumos_productos'
            : name === 'Consumido del Catálogo de Insumos y Carne'
            ? 'consumos_insumos'
            : name.toLowerCase().replace(/[^a-z0-9]/g, '-');
          categories.push({
            id: catId,
            name,
            subtotal,
            itemsCount: items.length,
            items
          });
        }
      });

      const month = dateStr.slice(0, 7);

      return {
        id: `sheet-${dateStr}`,
        month,
        dateStr,
        title: header.titulo || `${dateStr} - Hoja Costeo Cocina`,
        posSales: Number(header.pos_sales || 0),
        costoApertura: Number(header.costo_apertura || 0),
        costoBruto: Number(header.costo_bruto || 0),
        devoluciones: Number(header.devoluciones || 0),
        costoCierre: Number(header.costo_cierre || 0),
        costoConsumos: Number(header.costo_consumos || 0),
        costoMermas: Number(header.costo_mermas || 0),
        consumoReal: Number(header.consumo_real || 0),
        foodCostPorcentaje: Number(header.food_cost_porcentaje || 0),
        categories
      };
    });

    if (!dateParam) {
      cachedSheetsResponse = { sheets, expiry: Date.now() + 20000 };
    }

    return NextResponse.json({ sheets });
  } catch (error: any) {
    console.error('Error in GET /api/costeo-diario:', error);
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
}

export async function POST(request: Request) {
  try {
    cachedSheetsResponse = null;
    const body = await request.json();
    const {
      fecha,
      titulo,
      pos_sales,
      movimiento,
      targetView,
      actionMode,
      items,
      bulkConteos,
      action,
      importCarryOver,
      importCocinaCierre,
      importBodegaCierre,
      tipos,
      targetTypes
    } = body;

    if (action === 'UPDATE_INSUMO_PORTION_WEIGHT') {
      const insumoId = String(body.insumo_id || '').trim();
      const rawWeightKg = Number(body.peso_estandar_porcion_kg);
      if (!insumoId) {
        return NextResponse.json({ error: 'insumo_id es requerido' }, { status: 400 });
      }
      if (!Number.isFinite(rawWeightKg) || rawWeightKg < 0.01 || rawWeightKg > 5) {
        return NextResponse.json(
          { error: 'peso_estandar_porcion_kg debe estar entre 0.01 y 5 Kg' },
          { status: 400 }
        );
      }
      const weightKg = Number(rawWeightKg.toFixed(4));
      const { data: updated, error: updateErr } = await supabase
        .from('catalogo_insumos')
        .update({
          peso_estandar_porcion_kg: weightKg,
          updated_at: new Date().toISOString(),
        })
        .eq('id', insumoId)
        .select('id, nombre, peso_estandar_porcion_kg')
        .single();

      if (updateErr) {
        return NextResponse.json(
          { error: updateErr.message || 'No se pudo actualizar el gramaje por porción' },
          { status: 500 }
        );
      }

      cachedCatalog = null;
      cacheCatalogExpiry = 0;
      cachedSheetsResponse = null;
      await bumpPosCatalogVersion(supabase);

      return NextResponse.json({ success: true, insumo: updated });
    }

    const targetDate = fecha || bulkConteos?.fecha;
    if (!targetDate) {
      return NextResponse.json({ error: 'La fecha es requerida' }, { status: 400 });
    }

    // Catalog for insumo linking (60s memory cache)
    const catalog = await getCachedCatalog();

    // 0. Manejo de Creación de Hoja de Costeo e Importación Condicional de Existencias (Cocina y Bodega)
    if (action === 'CREATE_SHEET') {
      const { data: existingSheet } = await supabase
        .from('costeo_diario')
        .select('*')
        .eq('fecha', targetDate)
        .maybeSingle();

      if (!existingSheet) {
        await supabase
          .from('costeo_diario')
          .insert({
            fecha: targetDate,
            titulo: titulo || `${targetDate} - Hoja Costeo Cocina`,
            pos_sales: Number(pos_sales || 0),
            costo_apertura: 0,
            costo_bruto: 0,
            devoluciones: 0,
            costo_cierre: 0,
            costo_neto: 0,
            consumo_real: 0,
            food_cost_porcentaje: 0
          });
      }

      // Calcular el día inmediatamente anterior
      const [y, m, d] = targetDate.split('-').map(Number);
      const prevDt = new Date(Date.UTC(y, m - 1, d));
      prevDt.setUTCDate(prevDt.getUTCDate() - 1);
      const prevDate = prevDt.toISOString().split('T')[0];

      let importedCocinaCount = 0;
      let importedBodegaCount = 0;

      const shouldImportCocina = Boolean(importCocinaCierre !== undefined ? importCocinaCierre : importCarryOver);
      const shouldImportBodega = Boolean(importBodegaCierre);

      // 1. Importar Cierre de Cocina del día anterior como APERTURA (Inventario Cocina Amanece)
      if (shouldImportCocina) {
        const { data: prevCocinaRows } = await supabase
          .from('registros_costeo_cocina')
          .select('*')
          .eq('fecha', prevDate)
          .eq('tipo', 'CIERRE')
          .gt('cantidad', 0);

        if (prevCocinaRows && prevCocinaRows.length > 0) {
          // Eliminar si ya existía apertura en targetDate para evitar duplicar
          await supabase
            .from('registros_costeo_cocina')
            .delete()
            .eq('fecha', targetDate)
            .eq('tipo', 'APERTURA');

          const newAperturaRows = prevCocinaRows.map((r: any) => ({
            fecha: targetDate,
            tipo: 'APERTURA',
            insumo_id: r.insumo_id,
            nombre_insumo: r.nombre_insumo,
            categoria: r.categoria,
            cantidad: r.cantidad,
            unidad: r.unidad || 'Kg',
            costo_unitario: r.costo_unitario,
            valor_total: r.valor_total || (Number(r.cantidad || 0) * Number(r.costo_unitario || 0)),
            observaciones: `Inventario amanece importado del cierre de cocina ${prevDate}`
          }));

          if (newAperturaRows.length > 0) {
            await supabase
              .from('registros_costeo_cocina')
              .insert(newAperturaRows);
            importedCocinaCount = newAperturaRows.length;
          }
        } else {
          // Fallback a conteos_fisicos si no está en registros_costeo_cocina
          const { data: conteoCocina } = await supabase
            .from('conteos_fisicos')
            .select('id')
            .eq('fecha', prevDate)
            .in('tipo', ['COCINA_CIERRE', 'CIERRE'])
            .maybeSingle();

          if (conteoCocina) {
            const { data: detalles } = await supabase
              .from('conteos_fisicos_detalle')
              .select('*')
              .eq('conteo_id', conteoCocina.id)
              .gt('cantidad', 0);

            if (detalles && detalles.length > 0) {
              await supabase
                .from('registros_costeo_cocina')
                .delete()
                .eq('fecha', targetDate)
                .eq('tipo', 'APERTURA');

              const newAperturaRows = detalles.map((dt: any) => {
                const catItem = catalog.find((c: any) => c.nombre.toLowerCase() === (dt.nombre_insumo || '').toLowerCase());
                const unitPrice = Number(dt.costo_unitario || catItem?.costo_unitario_kg || 0);
                const qty = Number(dt.cantidad || 0);
                return {
                  fecha: targetDate,
                  tipo: 'APERTURA',
                  insumo_id: dt.insumo_id || catItem?.id || null,
                  nombre_insumo: dt.nombre_insumo,
                  categoria: dt.categoria || catItem?.categoria || 'Verduras e Insumos',
                  cantidad: qty,
                  unidad: dt.unidad || 'Kg',
                  costo_unitario: unitPrice,
                  valor_total: Number(dt.valor_total || (qty * unitPrice)),
                  observaciones: `Inventario amanece importado del cierre físico cocina ${prevDate}`
                };
              });

              if (newAperturaRows.length > 0) {
                await supabase
                  .from('registros_costeo_cocina')
                  .insert(newAperturaRows);
                importedCocinaCount = newAperturaRows.length;
              }
            }
          }
        }
      }

      // 2. Importar Cierre de Bodega del día anterior como BODEGA_APERTURA
      if (shouldImportBodega) {
        const { data: prevBodegaRows } = await supabase
          .from('registros_costeo_cocina')
          .select('*')
          .eq('fecha', prevDate)
          .eq('tipo', 'BODEGA_CIERRE')
          .gt('cantidad', 0);

        if (prevBodegaRows && prevBodegaRows.length > 0) {
          // Eliminar si ya existía bodega apertura en targetDate para evitar duplicar
          await supabase
            .from('registros_costeo_cocina')
            .delete()
            .eq('fecha', targetDate)
            .eq('tipo', 'BODEGA_APERTURA');

          const newBodegaAperturaRows = prevBodegaRows.map((r: any) => ({
            fecha: targetDate,
            tipo: 'BODEGA_APERTURA',
            insumo_id: r.insumo_id,
            nombre_insumo: r.nombre_insumo,
            categoria: r.categoria,
            cantidad: r.cantidad,
            unidad: r.unidad || 'Kg',
            costo_unitario: r.costo_unitario,
            valor_total: r.valor_total || (Number(r.cantidad || 0) * Number(r.costo_unitario || 0)),
            observaciones: `Inventario bodega amanece importado del cierre de bodega ${prevDate}`
          }));

          if (newBodegaAperturaRows.length > 0) {
            await supabase
              .from('registros_costeo_cocina')
              .insert(newBodegaAperturaRows);
            importedBodegaCount = newBodegaAperturaRows.length;
          }
        } else {
          // Fallback a conteos_fisicos si no está en registros_costeo_cocina
          const { data: conteoBodega } = await supabase
            .from('conteos_fisicos')
            .select('id')
            .eq('fecha', prevDate)
            .in('tipo', ['BODEGA_CIERRE', 'CIERRE_BODEGA'])
            .maybeSingle();

          if (conteoBodega) {
            const { data: detalles } = await supabase
              .from('conteos_fisicos_detalle')
              .select('*')
              .eq('conteo_id', conteoBodega.id)
              .gt('cantidad', 0);

            if (detalles && detalles.length > 0) {
              await supabase
                .from('registros_costeo_cocina')
                .delete()
                .eq('fecha', targetDate)
                .eq('tipo', 'BODEGA_APERTURA');

              const newBodegaAperturaRows = detalles.map((dt: any) => {
                const catItem = catalog.find((c: any) => c.nombre.toLowerCase() === (dt.nombre_insumo || '').toLowerCase());
                const unitPrice = Number(dt.costo_unitario || catItem?.costo_unitario_kg || 0);
                const qty = Number(dt.cantidad || 0);
                return {
                  fecha: targetDate,
                  tipo: 'BODEGA_APERTURA',
                  insumo_id: dt.insumo_id || catItem?.id || null,
                  nombre_insumo: dt.nombre_insumo,
                  categoria: dt.categoria || catItem?.categoria || 'Verduras e Insumos',
                  cantidad: qty,
                  unidad: dt.unidad || 'Kg',
                  costo_unitario: unitPrice,
                  valor_total: Number(dt.valor_total || (qty * unitPrice)),
                  observaciones: `Inventario bodega amanece importado del cierre físico bodega ${prevDate}`
                };
              });

              if (newBodegaAperturaRows.length > 0) {
                await supabase
                  .from('registros_costeo_cocina')
                  .insert(newBodegaAperturaRows);
                importedBodegaCount = newBodegaAperturaRows.length;
              }
            }
          }
        }
      }

      await syncCosteoDiarioSummary(targetDate, pos_sales, titulo);

      return NextResponse.json({
        success: true,
        fecha: targetDate,
        prevDate,
        importedCocinaCount,
        importedBodegaCount,
        importedItemsCount: importedCocinaCount + importedBodegaCount,
        sourceDate: prevDate
      });
    }

    // 1. Resetear / Limpiar hoja de costeo en Base de Datos (completo o selectivo por tipo)
    if (action === 'RESET_SHEET') {
      const rawTipos = tipos || targetTypes;
      const selectedTipos: string[] = Array.isArray(rawTipos) && rawTipos.length > 0 ? rawTipos : [];

      if (selectedTipos.length > 0) {
        // Normalizar tipos a los valores exactos en registros_costeo_cocina
        const dbTipos: string[] = [];
        selectedTipos.forEach((t: any) => {
          const upper = String(t).toUpperCase().trim();
          if (upper === 'APERTURA' || upper === 'COCINA_APERTURA' || upper === 'INVENTARIO_INICIAL_COCINA') {
            dbTipos.push('APERTURA');
          } else if (upper === 'TRASLADO' || upper === 'TRASLADOS' || upper === 'BODEGA_A_COCINA' || upper === 'MOVIMIENTOS' || upper === 'COCINA_MOVIMIENTOS') {
            dbTipos.push('TRASLADO');
          } else if (upper === 'DEVOLUCION' || upper === 'DEVOLUCIONES' || upper === 'DEVOLUCION_COCINA' || upper === 'COCINA_DEVOLUCIONES') {
            dbTipos.push('DEVOLUCION');
          } else if (upper === 'CIERRE' || upper === 'COCINA_CIERRE') {
            dbTipos.push('CIERRE');
          } else if (upper === 'BODEGA') {
            dbTipos.push('BODEGA_CIERRE', 'BODEGA_APERTURA');
          } else if (upper === 'BODEGA_APERTURA' || upper === 'BODEGA_INICIAL') {
            dbTipos.push('BODEGA_APERTURA');
          } else if (upper === 'BODEGA_CIERRE' || upper === 'CIERRE_BODEGA') {
            dbTipos.push('BODEGA_CIERRE');
          } else if (upper === 'MERMA' || upper === 'MERMAS') {
            dbTipos.push('MERMA');
          } else {
            dbTipos.push(upper);
          }
        });

        const { error: delErr } = await supabase
          .from('registros_costeo_cocina')
          .delete()
          .eq('fecha', targetDate)
          .in('tipo', dbTipos);

        if (delErr) {
          console.error('Error al eliminar registros por tipo:', delErr);
          throw delErr;
        }

        // Si se limpió APERTURA, CIERRE, BODEGA_APERTURA o BODEGA_CIERRE, limpiar también conteos_fisicos asociados
        const conteoTipos: string[] = [];
        if (dbTipos.includes('APERTURA')) conteoTipos.push('COCINA_APERTURA', 'APERTURA');
        if (dbTipos.includes('CIERRE')) conteoTipos.push('COCINA_CIERRE', 'CIERRE');
        if (dbTipos.includes('BODEGA_APERTURA')) conteoTipos.push('BODEGA_APERTURA');
        if (dbTipos.includes('BODEGA_CIERRE')) conteoTipos.push('BODEGA_CIERRE', 'CIERRE_BODEGA');

        if (conteoTipos.length > 0) {
          const { data: cList } = await supabase
            .from('conteos_fisicos')
            .select('id')
            .eq('fecha', targetDate)
            .in('tipo', conteoTipos);

          if (cList && cList.length > 0) {
            const cIds = cList.map((c: any) => c.id);
            await supabase.from('conteos_fisicos_detalle').delete().in('conteo_id', cIds);
            await supabase.from('conteos_fisicos').delete().in('id', cIds);
          }
        }
      } else {
        // Si no se especificaron tipos, eliminar todos los registros de la fecha
        const { error: delAllErr } = await supabase
          .from('registros_costeo_cocina')
          .delete()
          .eq('fecha', targetDate);

        if (delAllErr) {
          console.error('Error al vaciar hoja completa:', delAllErr);
          throw delAllErr;
        }

        // Vaciar también todos los conteos físicos de la fecha
        const { data: cList } = await supabase
          .from('conteos_fisicos')
          .select('id')
          .eq('fecha', targetDate);

        if (cList && cList.length > 0) {
          const cIds = cList.map((c: any) => c.id);
          await supabase.from('conteos_fisicos_detalle').delete().in('conteo_id', cIds);
          await supabase.from('conteos_fisicos').delete().in('id', cIds);
        }
      }

      // Sincronizar el resumen de costeo_diario en base de datos inmediatamente
      await syncCosteoDiarioSummary(targetDate);

      return NextResponse.json({ 
        success: true, 
        message: `Hoja ${targetDate} limpiada exitosamente` 
      });
    }

    // 2. Eliminar un ítem individual o sus registros
    if (action === 'DELETE_ITEM') {
      const { registroIds, itemName } = body;
      if (Array.isArray(registroIds) && registroIds.length > 0) {
        // Remove prefixes if any
        const cleanIds = registroIds.map((id: string) => id.replace(/^(am-|ci-|item-)/, ''));
        await supabase
          .from('registros_costeo_cocina')
          .delete()
          .in('id', cleanIds);
      } else if (itemName) {
        await supabase
          .from('registros_costeo_cocina')
          .delete()
          .eq('fecha', targetDate)
          .eq('nombre_insumo', itemName);
      }

      void syncCosteoDiarioSummary(targetDate);
      return NextResponse.json({ success: true });
    }

    // 3. Manejo de Carga Masiva (Bulk Conteos desde Añadir Conteos)
    const itemsList = items || bulkConteos?.items;
    if (itemsList && Array.isArray(itemsList)) {
      const rawTarget = (targetView || bulkConteos?.targetView || 'TRASLADOS').toUpperCase();
      const actualActionMode = (actionMode || bulkConteos?.actionMode || 'SUMAR').toUpperCase();

      // Mapear vista a tipo canónico de registro
      let targetTipo = 'TRASLADO';
      if (rawTarget === 'COCINA_APERTURA' || rawTarget === 'INVENTARIO_INICIAL_COCINA' || rawTarget === 'APERTURA') {
        targetTipo = 'APERTURA';
      } else if (rawTarget === 'DEVOLUCIONES' || rawTarget === 'DEVOLUCION_COCINA' || rawTarget === 'DEVOLUCION') {
        targetTipo = 'DEVOLUCION';
      } else if (rawTarget === 'COCINA_CIERRE' || rawTarget === 'CIERRE') {
        targetTipo = 'CIERRE';
      } else if (rawTarget === 'BODEGA_APERTURA') {
        targetTipo = 'BODEGA_APERTURA';
      } else if (rawTarget === 'BODEGA_CIERRE' || rawTarget === 'BODEGA') {
        targetTipo = 'BODEGA_CIERRE';
      } else if (rawTarget === 'CONSUMOS' || rawTarget === 'CONSUMO') {
        targetTipo = 'CONSUMO';
      } else if (rawTarget === 'MERMAS' || rawTarget === 'MERMA') {
        targetTipo = 'MERMA';
      }

      const rowsToInsert = itemsList.map((it: any) => {
        const rawName = it.nombre_insumo || it.name || it.itemName || '';
        const canonicalName = getCanonicalName(rawName, catalog);
        const catItem = catalog.find((c: any) => c.nombre.toLowerCase() === canonicalName.toLowerCase());

        const insumoId = it.insumo_id || catItem?.id || null;
        const categoria = catItem?.categoria || it.categoria || it.category || 'Verduras e Insumos';
        const qty = Number(it.cantidad || it.weightKg || it.qty || 0);
        const explicitPrice = Number(it.costo_unitario || it.unitPrice || 0);
        const unitPrice = explicitPrice > 0 ? explicitPrice : Number(catItem?.costo_unitario_kg || 0);
        const total = Number(it.total || it.estimatedTotal || (qty * unitPrice));

        return {
          fecha: targetDate,
          tipo: targetTipo,
          insumo_id: insumoId,
          nombre_insumo: canonicalName,
          categoria: categoria,
          cantidad: qty,
          unidad: it.unidad || it.baseUnit || it.unit || 'Kg',
          costo_unitario: unitPrice,
          valor_total: total,
          observaciones: it.observaciones || (actualActionMode === 'REEMPLAZAR' ? 'Carga manual conteo (=)' : 'Carga manual conteo (+)'),
          ...(targetTipo !== 'CONSUMO' && catItem?.ultima_factura_numero
            ? {
                factura_origen_numero: catItem.ultima_factura_numero,
                factura_origen_fecha: catItem.ultima_factura_fecha || null,
                factura_origen_proveedor: catItem.ultima_factura_proveedor || null,
              }
            : {}),
        };
      });

      if (actualActionMode === 'REEMPLAZAR') {
        const namesToReplace = rowsToInsert.map(r => r.nombre_insumo);
        if (namesToReplace.length > 0) {
          await supabase
            .from('registros_costeo_cocina')
            .delete()
            .eq('fecha', targetDate)
            .eq('tipo', targetTipo)
            .in('nombre_insumo', namesToReplace);
        }
      }

      if (rowsToInsert.length > 0) {
        const { error: insErr } = await supabase
          .from('registros_costeo_cocina')
          .insert(rowsToInsert);
        if (insErr) throw insErr;
      }

      await syncCosteoDiarioSummary(targetDate, pos_sales, titulo);

      return NextResponse.json({ success: true, count: itemsList.length });
    }

    if (action === 'BATCH_INSERT_POS' && Array.isArray(body?.movimientos) && body.movimientos.length > 0) {
      const resolveTipo = (raw: string) => {
        const upper = (raw || 'TRASLADO').toUpperCase();
        if (upper === 'INVENTARIO_INICIAL_COCINA' || upper === 'COCINA_APERTURA' || upper === 'APERTURA') return 'APERTURA';
        if (upper === 'DEVOLUCION_COCINA' || upper === 'DEVOLUCIONES' || upper === 'DEVOLUCION') return 'DEVOLUCION';
        if (upper === 'COCINA_CIERRE' || upper === 'CIERRE') return 'CIERRE';
        if (upper === 'BODEGA_APERTURA') return 'BODEGA_APERTURA';
        if (upper === 'BODEGA_CIERRE' || upper === 'BODEGA') return 'BODEGA_CIERRE';
        if (upper === 'CONSUMO' || upper === 'CONSUMOS') return 'CONSUMO';
        if (upper === 'MERMA' || upper === 'MERMAS') return 'MERMA';
        return 'TRASLADO';
      };

      const rows = body.movimientos.map((m: any) => {
        const targetTipo = resolveTipo(m.tipo || 'TRASLADO');
        const catItem = catalog.find(
          (c: any) => c.nombre.toLowerCase() === String(m.nombre_insumo || '').toLowerCase()
        );
        const canonicalName =
          targetTipo === 'CONSUMO'
            ? String(m.nombre_insumo || '').trim()
            : getCanonicalName(m.nombre_insumo, catalog);
        const targetCategoria =
          targetTipo === 'CONSUMO'
            ? String(m.categoria || '').includes('Producto')
              ? 'Consumido de Productos para la Venta'
              : 'Consumido del Catálogo de Insumos y Carne'
            : catItem?.categoria || m.categoria || 'Verduras e Insumos';
        const qty = Number(m.cantidad || 0);
        const explicitUnitPrice = Number(m.costo_unitario || 0);
        const unitPrice = explicitUnitPrice > 0 ? explicitUnitPrice : Number(catItem?.costo_unitario_kg || 0);
        const total = Number(m.total || Math.round(qty * unitPrice));
        const safeInsumoId = catItem?.id || (targetTipo === 'CONSUMO' ? null : (m.insumo_id || null));

        return {
          fecha: targetDate,
          tipo: targetTipo,
          insumo_id: safeInsumoId,
          nombre_insumo: canonicalName,
          categoria: targetCategoria,
          cantidad: qty,
          unidad: m.unidad || 'Kg',
          costo_unitario: unitPrice,
          valor_total: total,
          observaciones: m.observaciones || '',
          ...(m.idempotency_key ? { idempotency_key: String(m.idempotency_key) } : {}),
          ...(targetTipo !== 'CONSUMO' && catItem?.ultima_factura_numero
            ? {
                factura_origen_numero: catItem.ultima_factura_numero,
                factura_origen_fecha: catItem.ultima_factura_fecha || null,
                factura_origen_proveedor: catItem.ultima_factura_proveedor || null,
              }
            : {}),
        };
      });

      const { data: insertedRows, error: batchErr } = await supabase
        .from('registros_costeo_cocina')
        .upsert(rows, { onConflict: 'idempotency_key', ignoreDuplicates: true })
        .select();

      if (batchErr) throw batchErr;

      void syncCosteoDiarioSummary(targetDate, pos_sales, titulo);

      return NextResponse.json({ success: true, movimientos: insertedRows || [] });
    }

    // 4. Manejo de registro individual
    if (movimiento) {
      const rawTipo = (movimiento.tipo || 'TRASLADO').toUpperCase();
      let targetTipo = 'TRASLADO';
      if (rawTipo === 'INVENTARIO_INICIAL_COCINA' || rawTipo === 'COCINA_APERTURA' || rawTipo === 'APERTURA') {
        targetTipo = 'APERTURA';
      } else if (rawTipo === 'DEVOLUCION_COCINA' || rawTipo === 'DEVOLUCIONES' || rawTipo === 'DEVOLUCION') {
        targetTipo = 'DEVOLUCION';
      } else if (rawTipo === 'COCINA_CIERRE' || rawTipo === 'CIERRE') {
        targetTipo = 'CIERRE';
      } else if (rawTipo === 'BODEGA_APERTURA') {
        targetTipo = 'BODEGA_APERTURA';
      } else if (rawTipo === 'BODEGA_CIERRE' || rawTipo === 'BODEGA') {
        targetTipo = 'BODEGA_CIERRE';
      } else if (rawTipo === 'CONSUMO' || rawTipo === 'CONSUMOS') {
        targetTipo = 'CONSUMO';
      } else if (rawTipo === 'MERMA' || rawTipo === 'MERMAS') {
        targetTipo = 'MERMA';
      }

      let canonicalName = movimiento.nombre_insumo;
      let targetCategoria = movimiento.categoria;
      const catItem = catalog.find((c: any) => c.nombre.toLowerCase() === (movimiento.nombre_insumo || '').toLowerCase());

      if (targetTipo === 'CONSUMO') {
        canonicalName = (movimiento.nombre_insumo || '').trim();
        targetCategoria = (movimiento.categoria || '').includes('Producto')
          ? 'Consumido de Productos para la Venta'
          : 'Consumido del Catálogo de Insumos y Carne';
      } else {
        canonicalName = getCanonicalName(movimiento.nombre_insumo, catalog);
        targetCategoria = catItem?.categoria || movimiento.categoria || 'Verduras e Insumos';
      }

      const qty = Number(movimiento.cantidad || 0);
      const explicitUnitPrice = Number(movimiento.costo_unitario || 0);
      const unitPrice = explicitUnitPrice > 0 ? explicitUnitPrice : Number(catItem?.costo_unitario_kg || 0);
      const total = Number(movimiento.total || (qty * unitPrice));

      let rowResult = null;
      if (movimiento.id && !movimiento.id.startsWith('reg-') && !movimiento.id.startsWith('item-')) {
        // Actualizar registro existente
        const { data: updatedRow, error: upErr } = await supabase
          .from('registros_costeo_cocina')
          .update({
            cantidad: qty,
            costo_unitario: unitPrice,
            valor_total: total,
            observaciones: movimiento.observaciones || ''
          })
          .eq('id', movimiento.id)
          .select()
          .maybeSingle();
        if (upErr) throw upErr;
        rowResult = updatedRow;
      } else {
        const safeInsumoId = catItem?.id || (targetTipo === 'CONSUMO' ? null : (movimiento.insumo_id || null));

        const { data: newRow, error: insErr } = await supabase
          .from('registros_costeo_cocina')
          .insert({
            fecha: targetDate,
            tipo: targetTipo,
            insumo_id: safeInsumoId,
            nombre_insumo: canonicalName,
            categoria: targetCategoria,
            cantidad: qty,
            unidad: movimiento.unidad || 'Kg',
            costo_unitario: unitPrice,
            valor_total: total,
            observaciones: movimiento.observaciones || '',
            ...(targetTipo !== 'CONSUMO' && catItem?.ultima_factura_numero
              ? {
                  factura_origen_numero: catItem.ultima_factura_numero,
                  factura_origen_fecha: catItem.ultima_factura_fecha || null,
                  factura_origen_proveedor: catItem.ultima_factura_proveedor || null,
                }
              : {}),
          })
          .select()
          .single();

        if (insErr) throw insErr;
        rowResult = newRow;
      }

      void syncCosteoDiarioSummary(targetDate, pos_sales, titulo);

      return NextResponse.json({ success: true, movimiento: rowResult });
    }

    return NextResponse.json({ success: true });
  } catch (error: any) {
    console.error('Error in POST /api/costeo-diario:', error);
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
}

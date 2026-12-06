import type { SupabaseClient } from '@supabase/supabase-js';
import type {
  CategoriaPrincipal,
  GrupoPosSalida,
  MedidaSistema,
  NaturalezaGerencial,
  Subcategoria,
  TipoControlInventario,
} from '@/types/categorias';

export function normalizeTextKey(raw: string): string {
  return String(raw || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9\s/()-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function normalizeInsumoKey(raw: string): string {
  return String(raw || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export function normalizeProveedorKey(raw: string): string {
  const tokens = String(raw || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\b(s\s*a\s*s|sas|s\s*a|sa|ltda|bic|e\s*s\s*p|esp|e\s*i\s*c\s*e|eice|ips|est|de|del|la|las|los|y)\b/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .split(' ')
    .filter(Boolean);
  return Array.from(new Set(tokens)).sort().join(' ');
}

export function makeSlugUpper(nombre: string, prefix = 'CAT_'): string {
  const clean = String(nombre || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 40);
  return `${prefix}${clean || Date.now()}`;
}

export interface HierarchyFlatOption {
  subcategoria_id: string;
  subcategoria_nombre: string;
  subcategoria_norm: string;
  display_label: string;
  activa: boolean;
  categoria_principal_id: string;
  categoria_principal_nombre: string;
  categoria_principal_slug: string;
  naturaleza_gerencial: NaturalezaGerencial;
  codigo_puc: string | null;
  aplica_factura_proveedor: boolean;
  visible_en_pos: boolean;
  grupo_pos: GrupoPosSalida | null;
  categoria_par_caja_id: string | null;
  tipo_control_inventario_sugerido: TipoControlInventario;
  medida_sistema_sugerida: MedidaSistema;
}

export async function fetchHierarchyTree(
  supabase: SupabaseClient,
  options: { includeInactive?: boolean } = {}
): Promise<{
  principales: CategoriaPrincipal[];
  subcategorias: Subcategoria[];
  flatOptions: HierarchyFlatOption[];
}> {
  let qP = supabase
    .from('categorias_principales')
    .select('*')
    .order('orden_visual', { ascending: true })
    .order('nombre', { ascending: true });

  let qS = supabase
    .from('subcategorias')
    .select('*')
    .order('orden_visual', { ascending: true })
    .order('nombre', { ascending: true });

  if (!options.includeInactive) {
    qP = qP.eq('activa', true);
    qS = qS.eq('activa', true);
  }

  const [{ data: pRows, error: errP }, { data: sRows, error: errS }] = await Promise.all([qP, qS]);
  if (errP) throw errP;
  if (errS) throw errS;

  const pMap = new Map<string, CategoriaPrincipal>();
  const principales: CategoriaPrincipal[] = (pRows || []).map((p) => {
    const obj: CategoriaPrincipal = {
      ...(p as CategoriaPrincipal),
      subcategorias: [],
    };
    pMap.set(obj.id, obj);
    return obj;
  });

  const subcategorias: Subcategoria[] = [];
  const flatOptions: HierarchyFlatOption[] = [];

  for (const rawS of sRows || []) {
    const s = rawS as Subcategoria;
    const parent = pMap.get(s.categoria_principal_id);
    const grupoEfectivo = (s.grupo_pos || s.grupo_pos_override || parent?.grupo_pos || null) as GrupoPosSalida | null;
    const isRowActive = Boolean(s.activa && parent?.activa !== false);
    const enriched: Subcategoria = {
      ...s,
      categoria_principal_nombre: parent?.nombre,
      naturaleza_gerencial: parent?.naturaleza_gerencial,
      grupo_pos_efectivo: grupoEfectivo,
    };
    subcategorias.push(enriched);
    if (parent) {
      parent.subcategorias = parent.subcategorias || [];
      parent.subcategorias.push(enriched);

      flatOptions.push({
        subcategoria_id: s.id,
        subcategoria_nombre: s.nombre,
        subcategoria_norm: s.nombre_normalizado,
        display_label: isRowActive ? s.nombre : `${s.nombre} (Inactiva)`,
        activa: isRowActive,
        categoria_principal_id: parent.id,
        categoria_principal_nombre: parent.nombre,
        categoria_principal_slug: parent.codigo_slug,
        naturaleza_gerencial: parent.naturaleza_gerencial,
        codigo_puc: s.codigo_puc || parent.codigo_puc || null,
        aplica_factura_proveedor: parent.aplica_factura_proveedor,
        visible_en_pos: Boolean(parent.visible_en_pos && s.visible_en_pos),
        grupo_pos: grupoEfectivo,
        categoria_par_caja_id: parent.categoria_par_caja_id,
        tipo_control_inventario_sugerido: (s.tipo_control_inventario_sugerido || 'SOLO_COSTO') as TipoControlInventario,
        medida_sistema_sugerida: (s.medida_sistema_sugerida || 'UNIDADES') as MedidaSistema,
      });
    }
  }

  return { principales, subcategorias, flatOptions };
}

/**
 * Resuelve la Categoría Principal + Subcategoría para un ítem de Factura Proveedor o Salida POS.
 * Si se indica `context = 'CAJA_POS'` y la subcategoría proviene de una categoría de Factura
 * que tiene `categoria_par_caja_id`, enruta automáticamente al par equivalente pagado en caja.
 */
export function resolveClassificationForContext(
  flatOptions: HierarchyFlatOption[],
  params: {
    subcategoriaId?: string | null;
    subcategoriaNombre?: string | null;
    context?: 'FACTURA_PROVEEDOR' | 'CAJA_POS';
    fallbackGrupoPos?: GrupoPosSalida;
  }
): HierarchyFlatOption | null {
  const { subcategoriaId, subcategoriaNombre, context = 'FACTURA_PROVEEDOR', fallbackGrupoPos } = params;

  let matched: HierarchyFlatOption | undefined;
  if (subcategoriaId) {
    matched = flatOptions.find((o) => o.subcategoria_id === subcategoriaId);
  }

  if (!matched && subcategoriaNombre) {
    const target = normalizeTextKey(subcategoriaNombre);
    const pool =
      context === 'FACTURA_PROVEEDOR'
        ? flatOptions.filter((o) => o.aplica_factura_proveedor)
        : flatOptions.filter((o) => o.visible_en_pos);

    matched =
      pool.find((o) => o.subcategoria_norm === target) ||
      flatOptions.find((o) => o.subcategoria_norm === target) ||
      pool.find((o) => o.subcategoria_norm.includes(target) || target.includes(o.subcategoria_norm)) ||
      flatOptions.find((o) => o.subcategoria_norm.includes(target) || target.includes(o.subcategoria_norm));
  }

  if (matched && context === 'CAJA_POS' && !matched.visible_en_pos && matched.categoria_par_caja_id) {
    const paired = flatOptions.find(
      (o) =>
        o.categoria_principal_id === matched!.categoria_par_caja_id &&
        o.subcategoria_norm === matched!.subcategoria_norm
    );
    if (paired) return paired;
  }

  if (matched && context === 'FACTURA_PROVEEDOR' && !matched.aplica_factura_proveedor) {
    const invoiceCounterpart = flatOptions.find(
      (o) =>
        o.aplica_factura_proveedor &&
        o.categoria_par_caja_id === matched!.categoria_principal_id &&
        o.subcategoria_norm === matched!.subcategoria_norm
    );
    if (invoiceCounterpart) return invoiceCounterpart;
  }

  if (matched) return matched;

  if (context === 'CAJA_POS' && fallbackGrupoPos) {
    return (
      flatOptions.find((o) => o.visible_en_pos && o.grupo_pos === fallbackGrupoPos) ||
      flatOptions.find((o) => o.visible_en_pos) ||
      null
    );
  }

  if (context === 'FACTURA_PROVEEDOR') {
    return (
      flatOptions.find(
        (o) => o.aplica_factura_proveedor && o.subcategoria_norm === 'otros insumos'
      ) ||
      flatOptions.find((o) => o.aplica_factura_proveedor) ||
      null
    );
  }

  return null;
}

/**
 * Busca o crea de forma normalizada un insumo en `catalogo_insumos` sin generar duplicados.
 */
export async function ensureNormalizedCatalogItem(
  supabase: SupabaseClient,
  params: {
    nombre: string;
    unidad?: string;
    costoUnitario?: number;
    subcategoriaId?: string | null;
    subcategoriaNombre?: string | null;
    tipoItem?: 'INSUMO' | 'SERVICIO_GASTO' | 'MANO_OBRA';
  }
): Promise<{ id: string; nombre: string; subcategoria_id: string | null; created: boolean }> {
  const cleanName = String(params.nombre || '').replace(/\s+/g, ' ').trim();
  const norm = normalizeInsumoKey(cleanName);

  const { data: existing } = await supabase
    .from('catalogo_insumos')
    .select('id, nombre, subcategoria_id')
    .eq('nombre_normalizado', norm)
    .eq('activo', true)
    .maybeSingle();

  if (existing) {
    if (params.costoUnitario && params.costoUnitario > 0) {
      await supabase
        .from('catalogo_insumos')
        .update({
          ultimo_costo_compra: params.costoUnitario,
          updated_at: new Date().toISOString(),
        })
        .eq('id', existing.id);
    }
    return {
      id: existing.id,
      nombre: existing.nombre,
      subcategoria_id: existing.subcategoria_id || params.subcategoriaId || null,
      created: false,
    };
  }

  const codigo = `INS-${Date.now().toString().slice(-6)}-${Math.floor(Math.random() * 90 + 10)}`;
  const unidad = String(params.unidad || 'Und').trim() || 'Und';
  const subNombre = params.subcategoriaNombre || 'Otros Insumos';
  const esCarne = normalizeTextKey(subNombre).includes('carne');

  const { data: created, error } = await supabase
    .from('catalogo_insumos')
    .insert({
      codigo,
      nombre: cleanName,
      nombre_normalizado: norm,
      categoria: subNombre,
      subcategoria_id: params.subcategoriaId || null,
      subcategoria_concepto: subNombre,
      tipo_item: params.tipoItem || 'INSUMO',
      unidad_medida: unidad,
      tipo_medida: unidad.toLowerCase() === 'kg' ? 'KGS' : 'UNIDADES',
      controla_inventario_bodega: (params.tipoItem || 'INSUMO') === 'INSUMO',
      es_carne: esCarne,
      costo_unitario_kg: Number(params.costoUnitario || 0),
      ultimo_costo_compra: Number(params.costoUnitario || 0),
      stock_minimo_kg: 5,
      activo: true,
    })
    .select('id, nombre, subcategoria_id')
    .single();

  if (error) {
    // Manejo de concurrencia por índice único
    const { data: retry } = await supabase
      .from('catalogo_insumos')
      .select('id, nombre, subcategoria_id')
      .eq('nombre_normalizado', norm)
      .eq('activo', true)
      .maybeSingle();
    if (retry) {
      return {
        id: retry.id,
        nombre: retry.nombre,
        subcategoria_id: retry.subcategoria_id,
        created: false,
      };
    }
    throw error;
  }

  return {
    id: created.id,
    nombre: created.nombre,
    subcategoria_id: created.subcategoria_id,
    created: true,
  };
}

/**
 * Busca o crea de forma normalizada un proveedor en `proveedores` por NIT o nombre.
 */
export async function ensureNormalizedProveedor(
  supabase: SupabaseClient,
  params: { nombre: string; nit?: string | null }
): Promise<{ id: string; nombre: string; created: boolean }> {
  const cleanName = String(params.nombre || '').replace(/\s+/g, ' ').trim();
  const cleanNit = params.nit ? String(params.nit).trim() : null;

  if (cleanNit) {
    const { data: byNit } = await supabase
      .from('proveedores')
      .select('id, nombre')
      .or(`numero_documento.eq.${cleanNit},rut_nit.eq.${cleanNit}`)
      .eq('activo', true)
      .limit(1)
      .maybeSingle();
    if (byNit) {
      return { id: byNit.id, nombre: byNit.nombre, created: false };
    }
  }

  const { data: allProvs } = await supabase
    .from('proveedores')
    .select('id, nombre')
    .eq('activo', true);

  const exactNorm = normalizeInsumoKey(cleanName);
  const canonicalKey = normalizeProveedorKey(cleanName);

  const byName =
    (allProvs || []).find((p) => normalizeInsumoKey(p.nombre) === exactNorm) ||
    (allProvs || []).find((p) => canonicalKey && normalizeProveedorKey(p.nombre) === canonicalKey);

  if (byName) {
    return { id: byName.id, nombre: byName.nombre, created: false };
  }

  const { data: created, error } = await supabase
    .from('proveedores')
    .insert({
      nombre: cleanName,
      nombre_normalizado: exactNorm,
      numero_documento: cleanNit,
      rut_nit: cleanNit,
      activo: true,
    })
    .select('id, nombre')
    .single();

  if (error) throw error;
  return { id: created.id, nombre: created.nombre, created: true };
}

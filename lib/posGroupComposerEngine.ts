import type {
  ComponenteCompuestoElegido,
  GroupInstanceStatus,
  ModoPrecioGrupo,
  PosOrdenItem,
  PosProductoGrupo,
  PosProductoGrupoOpcion,
  PosRootCatalogTab,
  ProductoVenta,
} from '@/components/pos/types';

export type {
  ComponenteCompuestoElegido,
  GroupInstanceStatus,
  ModoPrecioGrupo,
  PosOrdenItem,
  PosProductoGrupo,
  PosProductoGrupoOpcion,
  PosRootCatalogTab,
  ProductoVenta,
};

export interface GroupSelectionEntry {
  grupo_id: string;
  grupo_nombre: string;
  grupo_orden: number;
  opcion_id: string;
  opcion_nombre: string;
  codigo_rapido?: string | null;
  producto_ref_id?: string | null;
  precio_base_opcion: number;
  recargo_precio: number;
}

export interface GroupInstanceMeta {
  group_instance_id: string;
  parent_producto_id: string;
  parent_nombre: string;
  es_grupo_menu_dia: boolean;
  modo_precio: ModoPrecioGrupo;
  status: GroupInstanceStatus;
}

export interface ParsedGroupInstance {
  meta: GroupInstanceMeta;
  selections: GroupSelectionEntry[];
}

export interface GroupComposerState {
  rootTab: PosRootCatalogTab;
  activeGroupProductId: string | null;
  activeCategoryId: string | null;
  activeGroupInstanceId: string | null;
  queueInstanceIds: string[];
  manualBacktrackActive: boolean;
}

export type ShortcutParseResult =
  | { kind: 'EXACT_LITERAL_CODE'; product: ProductoVenta; qty: 1 }
  | { kind: 'MULTIPLIED_CODE'; code: string; qty: 1 | 2 | 3 | 4 | 5 }
  | { kind: 'OUT_OF_RANGE_QTY'; code: string; attemptedQty: number }
  | { kind: 'PLAIN_QUERY'; query: string };

export interface GroupPricingResult {
  resolvedProductoId: string;
  resolvedCodigo: string;
  resolvedNombre: string;
  precioUnitario: number;
  tarifaImpoconsumo: number;
}

export interface ComposerPickParams {
  state: GroupComposerState;
  parent: ProductoVenta;
  grupo: PosProductoGrupo;
  opcion: PosProductoGrupoOpcion;
  items: ReadonlyArray<PosOrdenItem>;
  catalogById: ReadonlyMap<string, ProductoVenta>;
  generateInstanceId?: () => string;
  qty?: number;
  manualNote?: string | null;
}

export interface ComposerBatchParams {
  state: GroupComposerState;
  parent: ProductoVenta;
  qty: 1 | 2 | 3 | 4 | 5;
  catalogById: ReadonlyMap<string, ProductoVenta>;
  initialSelection?: {
    grupo: PosProductoGrupo;
    opcion: PosProductoGrupoOpcion;
  } | null;
  generateInstanceId?: () => string;
  manualNote?: string | null;
}

export interface ComposerGeneratedItemPayload {
  group_instance_id: string;
  producto_id: string;
  codigo_producto: string;
  nombre_producto: string;
  cantidad: number;
  precio_unitario: number;
  tarifa_impuesto: number;
  notas_comanda: string;
  componentes_compuesto: ComponenteCompuestoElegido[];
}

export type ComposerMutationAction =
  | { type: 'NONE' }
  | { type: 'INSERT_ITEMS'; items: ComposerGeneratedItemPayload[] }
  | { type: 'UPDATE_ITEM'; item_id?: string; payload: ComposerGeneratedItemPayload };

export interface ComposerTransitionResult {
  nextState: GroupComposerState;
  mutation: ComposerMutationAction;
  rejectedReason?: string;
}

export interface PendingGroupInstanceSummary {
  item: PosOrdenItem;
  parsed: ParsedGroupInstance;
  missingGroupNames: string[];
}

export interface PromotedGroupItemUpdate {
  item_id: string;
  group_instance_id: string;
  componentes_compuesto: ComponenteCompuestoElegido[];
}

export const GROUP_META_SENTINEL = '__GROUP_META__';

const MULTIPLIED_CODE_REGEX = /^([A-Za-z0-9._-]+)[xX]([1-5])$/;
const OUT_OF_RANGE_CODE_REGEX = /^([A-Za-z0-9._-]+)[xX](0|[6-9]|\d{2,})$/;

let fallbackInstanceCounter = 0;

function defaultGenerateInstanceId(): string {
  fallbackInstanceCounter += 1;
  return `grp_inst_${fallbackInstanceCounter}`;
}

export function createInitialGroupComposerState(
  rootTab: PosRootCatalogTab = 'TODAS',
): GroupComposerState {
  return {
    rootTab,
    activeGroupProductId: null,
    activeCategoryId: null,
    activeGroupInstanceId: null,
    queueInstanceIds: [],
    manualBacktrackActive: false,
  };
}

export function isMenuDelDiaGroupProduct(
  p: Pick<ProductoVenta, 'es_grupo_menu_dia' | 'es_compuesto' | 'codigo'> | null | undefined,
): boolean {
  if (!p) return false;
  if (Boolean(p.es_grupo_menu_dia)) return true;
  if (Boolean(p.es_compuesto) && String(p.codigo || '').trim().toUpperCase() === 'MENU-DIA') {
    return true;
  }
  return false;
}

export function getGroupParentProducts(
  productos: ReadonlyArray<ProductoVenta>,
  query?: string | null,
): ProductoVenta[] {
  const q = (query ?? '').trim().toLowerCase();
  return productos.filter((p) => {
    if (!p.es_compuesto || isMenuDelDiaGroupProduct(p)) return false;
    if (!q) return true;
    return (
      p.nombre.toLowerCase().includes(q) ||
      (p.codigo || '').toLowerCase().includes(q)
    );
  });
}

export function isGroupComposerFocusLocked(
  state: Pick<
    GroupComposerState,
    'rootTab' | 'activeGroupProductId' | 'activeGroupInstanceId' | 'queueInstanceIds'
  >,
): boolean {
  return (
    state.activeGroupInstanceId !== null ||
    state.queueInstanceIds.length > 0 ||
    (state.rootTab === 'GRUPOS' && state.activeGroupProductId !== null)
  );
}

export function switchComposerRootTab(
  state: GroupComposerState,
  targetTab: PosRootCatalogTab,
  menuDiaProduct?: ProductoVenta | null,
): GroupComposerState {
  if (isGroupComposerFocusLocked(state) && targetTab !== state.rootTab) {
    return state;
  }
  if (targetTab === 'MENU_DEL_DIA') {
    const starter = menuDiaProduct
      ? getPrincipalGroup(menuDiaProduct) ?? getSortedGroups(menuDiaProduct)[0] ?? null
      : null;
    return {
      ...state,
      rootTab: 'MENU_DEL_DIA',
      activeGroupProductId: menuDiaProduct?.id ?? null,
      activeCategoryId: starter?.id ?? null,
    };
  }
  if (targetTab === 'GRUPOS') {
    return {
      ...state,
      rootTab: 'GRUPOS',
      activeGroupProductId: null,
      activeCategoryId: null,
    };
  }
  return {
    ...state,
    rootTab: 'TODAS',
    activeGroupProductId: null,
    activeCategoryId: null,
  };
}

export interface ComposerEscapeResult {
  nextState: GroupComposerState;
  emptyDraftItemIdsToRemove: string[];
}

export function applyComposerEscape(
  state: GroupComposerState,
  items: ReadonlyArray<PosOrdenItem> = [],
): ComposerEscapeResult {
  const trackedIds = new Set<string>(state.queueInstanceIds);
  if (state.activeGroupInstanceId) {
    trackedIds.add(state.activeGroupInstanceId);
  }
  const emptyDraftItemIdsToRemove: string[] = [];
  if (trackedIds.size > 0) {
    for (const it of items) {
      if (it.estado_comanda !== 'PENDIENTE') continue;
      const parsed = deserializeGroupInstanceFromItem(it);
      if (
        parsed &&
        trackedIds.has(parsed.meta.group_instance_id) &&
        parsed.selections.length === 0
      ) {
        emptyDraftItemIdsToRemove.push(it.id);
      }
    }
  }
  return {
    nextState: createInitialGroupComposerState('TODAS'),
    emptyDraftItemIdsToRemove,
  };
}

export function getSortedGroups(parent: ProductoVenta): PosProductoGrupo[] {
  const groups = parent.grupos_compuesto ?? [];
  return [...groups].sort((a, b) => (a.orden ?? 0) - (b.orden ?? 0));
}

export function resolveModoPrecio(parent: ProductoVenta): ModoPrecioGrupo {
  if (parent.modo_precio === 'PRECIO_OPCION_PRINCIPAL' || parent.modo_precio === 'PRECIO_PLATO_BASE') {
    return parent.modo_precio;
  }
  return parent.es_grupo_menu_dia ? 'PRECIO_OPCION_PRINCIPAL' : 'PRECIO_PLATO_BASE';
}

export function getPrincipalGroup(parent: ProductoVenta): PosProductoGrupo | null {
  const sorted = getSortedGroups(parent);
  if (sorted.length === 0) return null;
  const explicit = sorted.find((g) => g.es_paso_precio_principal === true);
  return explicit ?? sorted[0];
}

export function parseSearchShortcut(
  rawInput: string,
  catalog: ReadonlyArray<ProductoVenta>,
): ShortcutParseResult {
  const trimmed = rawInput.trim();
  if (!trimmed) {
    return { kind: 'PLAIN_QUERY', query: '' };
  }

  const normalized = trimmed.toLowerCase();
  const exactProduct = catalog.find(
    (p) => (p.codigo ?? '').trim().toLowerCase() === normalized,
  );
  if (exactProduct) {
    return { kind: 'EXACT_LITERAL_CODE', product: exactProduct, qty: 1 };
  }

  const validMatch = MULTIPLIED_CODE_REGEX.exec(trimmed);
  if (validMatch) {
    const qty = Number(validMatch[2]) as 1 | 2 | 3 | 4 | 5;
    return { kind: 'MULTIPLIED_CODE', code: validMatch[1], qty };
  }

  const outOfRangeMatch = OUT_OF_RANGE_CODE_REGEX.exec(trimmed);
  if (outOfRangeMatch) {
    return {
      kind: 'OUT_OF_RANGE_QTY',
      code: outOfRangeMatch[1],
      attemptedQty: Number(outOfRangeMatch[2]),
    };
  }

  return { kind: 'PLAIN_QUERY', query: trimmed };
}

export function buildGroupSelectionEntry(
  grupo: PosProductoGrupo,
  opcion: PosProductoGrupoOpcion,
  catalogById: ReadonlyMap<string, ProductoVenta>,
): GroupSelectionEntry {
  const refProduct = opcion.producto_ref_id
    ? catalogById.get(opcion.producto_ref_id)
    : undefined;
  const recargo = Math.max(0, Number(opcion.precio_adicional ?? 0));
  const precioBase = refProduct ? Math.max(0, Number(refProduct.precio_total ?? 0)) : 0;

  return {
    grupo_id: grupo.id,
    grupo_nombre: grupo.nombre,
    grupo_orden: grupo.orden ?? 0,
    opcion_id: opcion.id,
    opcion_nombre: opcion.nombre,
    codigo_rapido: opcion.codigo_rapido ?? refProduct?.codigo ?? null,
    producto_ref_id: opcion.producto_ref_id ?? null,
    precio_base_opcion: precioBase,
    recargo_precio: recargo,
  };
}

export function computeGroupInstancePricing(
  parent: ProductoVenta,
  selections: ReadonlyArray<GroupSelectionEntry>,
  catalogById: ReadonlyMap<string, ProductoVenta>,
): GroupPricingResult {
  const modoPrecio = resolveModoPrecio(parent);
  const sumRecargos = selections.reduce(
    (acc, s) => acc + Math.max(0, Number(s.recargo_precio ?? 0)),
    0,
  );

  if (modoPrecio === 'PRECIO_OPCION_PRINCIPAL') {
    const principalGroup = getPrincipalGroup(parent);
    const principalSel = principalGroup
      ? selections.find((s) => s.grupo_id === principalGroup.id)
      : selections[0];

    const refProduct = principalSel?.producto_ref_id
      ? catalogById.get(principalSel.producto_ref_id)
      : undefined;

    const basePrice = refProduct
      ? Math.max(0, Number(refProduct.precio_total ?? 0))
      : principalSel && principalSel.precio_base_opcion > 0
        ? principalSel.precio_base_opcion
        : Math.max(0, Number(parent.precio_total ?? 0));

    return {
      resolvedProductoId: refProduct?.id ?? principalSel?.producto_ref_id ?? parent.id,
      resolvedCodigo: refProduct?.codigo ?? principalSel?.codigo_rapido ?? parent.codigo,
      resolvedNombre: refProduct?.nombre ?? principalSel?.opcion_nombre ?? parent.nombre,
      precioUnitario: Math.max(0, basePrice + sumRecargos),
      tarifaImpoconsumo: refProduct?.tarifa_impoconsumo ?? parent.tarifa_impoconsumo ?? 8,
    };
  }

  return {
    resolvedProductoId: parent.id,
    resolvedCodigo: parent.codigo,
    resolvedNombre: parent.nombre,
    precioUnitario: Math.max(0, Number(parent.precio_total ?? 0) + sumRecargos),
    tarifaImpoconsumo: parent.tarifa_impoconsumo ?? 8,
  };
}

export function serializeGroupInstanceComponentes(
  meta: GroupInstanceMeta,
  selections: ReadonlyArray<GroupSelectionEntry>,
): ComponenteCompuestoElegido[] {
  const sortedSelections = [...selections].sort(
    (a, b) => (a.grupo_orden ?? 0) - (b.grupo_orden ?? 0),
  );

  const sentinel: ComponenteCompuestoElegido = {
    grupo: GROUP_META_SENTINEL,
    opcion: meta.status,
    group_instance_id: meta.group_instance_id,
    parent_producto_id: meta.parent_producto_id,
    parent_nombre: meta.parent_nombre,
    es_grupo_menu_dia: meta.es_grupo_menu_dia,
    modo_precio: meta.modo_precio,
    status: meta.status,
  };

  const entries: ComponenteCompuestoElegido[] = sortedSelections.map((s) => ({
    grupo: s.grupo_nombre,
    opcion: s.opcion_nombre,
    grupo_id: s.grupo_id,
    grupo_orden: s.grupo_orden,
    opcion_id: s.opcion_id,
    codigo_rapido: s.codigo_rapido ?? null,
    producto_ref_id: s.producto_ref_id ?? null,
    precio_adicional: Math.max(0, Number(s.recargo_precio ?? 0)),
    precio_base_opcion: Math.max(0, Number(s.precio_base_opcion ?? 0)),
  }));

  return [sentinel, ...entries];
}

export function deserializeGroupInstanceFromItem(
  item: PosOrdenItem,
): ParsedGroupInstance | null {
  const raw = item.componentes_compuesto;
  if (!Array.isArray(raw) || raw.length === 0) return null;

  const sentinel = raw.find((c) => c.grupo === GROUP_META_SENTINEL);
  if (!sentinel || !sentinel.group_instance_id) return null;

  const meta: GroupInstanceMeta = {
    group_instance_id: sentinel.group_instance_id,
    parent_producto_id: sentinel.parent_producto_id ?? item.producto_id ?? '',
    parent_nombre: sentinel.parent_nombre ?? item.nombre_producto,
    es_grupo_menu_dia: Boolean(sentinel.es_grupo_menu_dia),
    modo_precio:
      sentinel.modo_precio === 'PRECIO_OPCION_PRINCIPAL'
        ? 'PRECIO_OPCION_PRINCIPAL'
        : 'PRECIO_PLATO_BASE',
    status: sentinel.status === 'COMPLETO' ? 'COMPLETO' : 'EN_CONSTRUCCION',
  };

  const selections: GroupSelectionEntry[] = raw
    .filter((c) => c.grupo !== GROUP_META_SENTINEL)
    .map((c, idx) => ({
      grupo_id: c.grupo_id ?? `legacy_grp_${idx}`,
      grupo_nombre: c.grupo,
      grupo_orden: c.grupo_orden ?? idx + 1,
      opcion_id: c.opcion_id ?? `legacy_opt_${idx}`,
      opcion_nombre: c.opcion,
      codigo_rapido: c.codigo_rapido ?? null,
      producto_ref_id: c.producto_ref_id ?? null,
      precio_base_opcion: Math.max(0, Number(c.precio_base_opcion ?? 0)),
      recargo_precio: Math.max(0, Number(c.precio_adicional ?? 0)),
    }));

  return { meta, selections };
}

export function formatGroupSelectionsNote(
  selections: ReadonlyArray<GroupSelectionEntry>,
  manualNote?: string | null,
): string {
  const sorted = [...selections].sort(
    (a, b) => (a.grupo_orden ?? 0) - (b.grupo_orden ?? 0),
  );
  const block =
    sorted.length > 0
      ? `[${sorted.map((s) => `${s.grupo_nombre}: ${s.opcion_nombre}`).join(' | ')}]`
      : '';
  const cleanManual = (manualNote ?? '').trim();
  if (block && cleanManual) return `${block} · ${cleanManual}`;
  return block || cleanManual;
}

export function extractManualNoteFromComanda(
  notasComanda: string | null | undefined,
): string {
  const raw = (notasComanda ?? '').trim();
  if (!raw) return '';
  const stripped = raw.replace(/^\[[^\]]*\]\s*(?:·\s*)?/, '').trim();
  return stripped;
}

export function buildCanonicalSelectionSignature(
  parentProductoId: string,
  selections: ReadonlyArray<GroupSelectionEntry>,
): string {
  const sorted = [...selections].sort((a, b) => {
    const orderDiff = (a.grupo_orden ?? 0) - (b.grupo_orden ?? 0);
    if (orderDiff !== 0) return orderDiff;
    const grpDiff = a.grupo_id.localeCompare(b.grupo_id);
    if (grpDiff !== 0) return grpDiff;
    return a.opcion_id.localeCompare(b.opcion_id);
  });

  const parts = sorted.map(
    (s) => `${s.grupo_id}:${s.opcion_id}:${Math.max(0, Number(s.recargo_precio ?? 0))}`,
  );
  return `${parentProductoId}::${parts.join('|')}`;
}

export function canConsolidatePendingItems(
  existing: PosOrdenItem,
  candidate: PosOrdenItem,
): boolean {
  if (existing.estado_comanda !== 'PENDIENTE' || candidate.estado_comanda !== 'PENDIENTE') {
    return false;
  }
  if (existing.producto_id !== candidate.producto_id) return false;
  if (existing.codigo_producto !== candidate.codigo_producto) return false;
  if (Number(existing.precio_unitario) !== Number(candidate.precio_unitario)) return false;

  const parsedExisting = deserializeGroupInstanceFromItem(existing);
  const parsedCandidate = deserializeGroupInstanceFromItem(candidate);

  if (!parsedExisting && !parsedCandidate) {
    const existingHasComp =
      Array.isArray(existing.componentes_compuesto) && existing.componentes_compuesto.length > 0;
    const candidateHasComp =
      Array.isArray(candidate.componentes_compuesto) && candidate.componentes_compuesto.length > 0;
    if (existingHasComp || candidateHasComp) return false;
    return (existing.notas_comanda ?? '').trim() === (candidate.notas_comanda ?? '').trim();
  }

  if (!parsedExisting || !parsedCandidate) {
    return false;
  }

  if (
    parsedExisting.meta.status !== 'COMPLETO' ||
    parsedCandidate.meta.status !== 'COMPLETO'
  ) {
    return false;
  }

  const sigExisting = buildCanonicalSelectionSignature(
    parsedExisting.meta.parent_producto_id,
    parsedExisting.selections,
  );
  const sigCandidate = buildCanonicalSelectionSignature(
    parsedCandidate.meta.parent_producto_id,
    parsedCandidate.selections,
  );

  if (sigExisting !== sigCandidate) return false;

  return (
    extractManualNoteFromComanda(existing.notas_comanda) ===
    extractManualNoteFromComanda(candidate.notas_comanda)
  );
}

export function computeInstanceStatus(
  parent: ProductoVenta,
  selections: ReadonlyArray<GroupSelectionEntry>,
): GroupInstanceStatus {
  const sorted = getSortedGroups(parent);
  const selectedGroupIds = new Set(selections.map((s) => s.grupo_id));
  const allMandatoryCovered = sorted.every((g) => {
    const isMandatory = g.obligatorio || (g.min_selecciones ?? 0) > 0;
    return !isMandatory || selectedGroupIds.has(g.id);
  });
  return allMandatoryCovered ? 'COMPLETO' : 'EN_CONSTRUCCION';
}

export function findFirstMissingMandatoryGroup(
  parent: ProductoVenta,
  selections: ReadonlyArray<GroupSelectionEntry>,
): PosProductoGrupo | null {
  const sorted = getSortedGroups(parent);
  const selectedGroupIds = new Set(selections.map((s) => s.grupo_id));
  return (
    sorted.find((g) => {
      const isMandatory = g.obligatorio || (g.min_selecciones ?? 0) > 0;
      return isMandatory && !selectedGroupIds.has(g.id);
    }) ?? null
  );
}

function findItemByGroupInstanceId(
  items: ReadonlyArray<PosOrdenItem>,
  groupInstanceId: string | null,
): { item: PosOrdenItem; parsed: ParsedGroupInstance } | null {
  if (!groupInstanceId) return null;
  for (const item of items) {
    const parsed = deserializeGroupInstanceFromItem(item);
    if (parsed && parsed.meta.group_instance_id === groupInstanceId) {
      return { item, parsed };
    }
  }
  return null;
}

export function canNavigateToGroupStep(
  state: GroupComposerState,
  parent: ProductoVenta,
  targetGroupId: string,
  items: ReadonlyArray<PosOrdenItem>,
): { allowed: boolean; reason?: string } {
  const sorted = getSortedGroups(parent);
  if (sorted.length === 0) return { allowed: false, reason: 'El grupo no tiene categorías configuradas' };

  const starterGroup =
    resolveModoPrecio(parent) === 'PRECIO_OPCION_PRINCIPAL'
      ? getPrincipalGroup(parent) ?? sorted[0]
      : sorted[0];

  if (targetGroupId === starterGroup.id) {
    return { allowed: true };
  }

  const activeMatch = findItemByGroupInstanceId(items, state.activeGroupInstanceId);
  if (!activeMatch) {
    return {
      allowed: false,
      reason: parent.es_grupo_menu_dia
        ? 'Elige primero la Proteína para iniciar el Menú del Día'
        : 'Elige primero el paso inicial del grupo',
    };
  }

  if (resolveModoPrecio(parent) === 'PRECIO_OPCION_PRINCIPAL') {
    const hasPrincipal = activeMatch.parsed.selections.some(
      (s) => s.grupo_id === starterGroup.id,
    );
    if (!hasPrincipal) {
      return {
        allowed: false,
        reason: 'Elige primero la Proteína para iniciar el Menú del Día',
      };
    }
  }

  return { allowed: true };
}

export function selectComposerCategoryStep(
  state: GroupComposerState,
  parent: ProductoVenta,
  targetGroupId: string,
  items: ReadonlyArray<PosOrdenItem>,
): { nextState: GroupComposerState; allowed: boolean; reason?: string } {
  const check = canNavigateToGroupStep(state, parent, targetGroupId, items);
  if (!check.allowed) {
    const starter =
      resolveModoPrecio(parent) === 'PRECIO_OPCION_PRINCIPAL'
        ? getPrincipalGroup(parent) ?? getSortedGroups(parent)[0]
        : getSortedGroups(parent)[0];
    return {
      nextState: {
        ...state,
        activeCategoryId: starter?.id ?? state.activeCategoryId,
        manualBacktrackActive: false,
      },
      allowed: false,
      reason: check.reason,
    };
  }

  const activeMatch = findItemByGroupInstanceId(items, state.activeGroupInstanceId);
  const alreadySelectedInStep = Boolean(
    activeMatch?.parsed.selections.some((s) => s.grupo_id === targetGroupId),
  );

  return {
    nextState: {
      ...state,
      activeCategoryId: targetGroupId,
      manualBacktrackActive: alreadySelectedInStep,
    },
    allowed: true,
  };
}

export function applyComposerOptionPick(
  params: ComposerPickParams,
): ComposerTransitionResult {
  const {
    state,
    parent,
    grupo,
    opcion,
    items,
    catalogById,
    generateInstanceId = defaultGenerateInstanceId,
    qty = 1,
    manualNote,
  } = params;

  const sortedGroups = getSortedGroups(parent);
  const starterGroup =
    resolveModoPrecio(parent) === 'PRECIO_OPCION_PRINCIPAL'
      ? getPrincipalGroup(parent) ?? sortedGroups[0]
      : sortedGroups[0];

  const activeMatch = findItemByGroupInstanceId(items, state.activeGroupInstanceId);

  if (!activeMatch && starterGroup && grupo.id !== starterGroup.id) {
    return {
      nextState: {
        ...state,
        activeCategoryId: starterGroup.id,
        manualBacktrackActive: false,
      },
      mutation: { type: 'NONE' },
      rejectedReason: parent.es_grupo_menu_dia
        ? 'Elige primero la Proteína para iniciar el Menú del Día'
        : 'Elige primero el paso inicial del grupo',
    };
  }

  const newEntry = buildGroupSelectionEntry(grupo, opcion, catalogById);

  if (activeMatch) {
    if (activeMatch.item.estado_comanda !== 'PENDIENTE') {
      return {
        nextState: state,
        mutation: { type: 'NONE' },
        rejectedReason: 'Solo se pueden editar ítems en estado PENDIENTE',
      };
    }

    const updatedSelections = [
      ...activeMatch.parsed.selections.filter((s) => s.grupo_id !== grupo.id),
      newEntry,
    ];
    const nextStatus = computeInstanceStatus(parent, updatedSelections);
    const pricing = computeGroupInstancePricing(parent, updatedSelections, catalogById);
    const preservedManualNote =
      manualNote !== undefined
        ? manualNote
        : extractManualNoteFromComanda(activeMatch.item.notas_comanda);
    const notasComanda = formatGroupSelectionsNote(updatedSelections, preservedManualNote);

    const updatedMeta: GroupInstanceMeta = {
      ...activeMatch.parsed.meta,
      status: nextStatus,
    };

    const payload: ComposerGeneratedItemPayload = {
      group_instance_id: updatedMeta.group_instance_id,
      producto_id: pricing.resolvedProductoId,
      codigo_producto: pricing.resolvedCodigo,
      nombre_producto: pricing.resolvedNombre,
      cantidad: activeMatch.item.cantidad || 1,
      precio_unitario: pricing.precioUnitario,
      tarifa_impuesto: pricing.tarifaImpoconsumo,
      notas_comanda: notasComanda,
      componentes_compuesto: serializeGroupInstanceComponentes(updatedMeta, updatedSelections),
    };

    if (nextStatus === 'EN_CONSTRUCCION') {
      const nextMissing = findFirstMissingMandatoryGroup(parent, updatedSelections);
      const nextQueue = state.queueInstanceIds.includes(updatedMeta.group_instance_id)
        ? state.queueInstanceIds
        : [...state.queueInstanceIds, updatedMeta.group_instance_id];

      return {
        nextState: {
          ...state,
          activeGroupInstanceId: updatedMeta.group_instance_id,
          activeCategoryId: nextMissing?.id ?? sortedGroups[0]?.id ?? null,
          queueInstanceIds: nextQueue,
          manualBacktrackActive: false,
        },
        mutation: {
          type: 'UPDATE_ITEM',
          item_id: activeMatch.item.id,
          payload,
        },
      };
    }

    const remainingQueue = state.queueInstanceIds.filter(
      (id) => id !== updatedMeta.group_instance_id,
    );

    if (remainingQueue.length > 0) {
      const nextInstanceId = remainingQueue[0];
      const nextMatch = findItemByGroupInstanceId(items, nextInstanceId);
      const nextMissing = nextMatch
        ? findFirstMissingMandatoryGroup(parent, nextMatch.parsed.selections)
        : sortedGroups[0] ?? null;

      return {
        nextState: {
          ...state,
          activeGroupInstanceId: nextInstanceId,
          activeCategoryId: nextMissing?.id ?? sortedGroups[0]?.id ?? null,
          queueInstanceIds: remainingQueue,
          manualBacktrackActive: false,
        },
        mutation: {
          type: 'UPDATE_ITEM',
          item_id: activeMatch.item.id,
          payload,
        },
      };
    }

    return {
      nextState: {
        ...state,
        activeGroupProductId:
          state.rootTab === 'GRUPOS' ? null : state.activeGroupProductId,
        activeGroupInstanceId: null,
        activeCategoryId:
          state.rootTab === 'GRUPOS'
            ? null
            : starterGroup?.id ?? sortedGroups[0]?.id ?? null,
        queueInstanceIds: [],
        manualBacktrackActive: false,
      },
      mutation: {
        type: 'UPDATE_ITEM',
        item_id: activeMatch.item.id,
        payload,
      },
    };
  }

  const groupInstanceId = generateInstanceId();
  const selections = [newEntry];
  const status = computeInstanceStatus(parent, selections);
  const pricing = computeGroupInstancePricing(parent, selections, catalogById);
  const meta: GroupInstanceMeta = {
    group_instance_id: groupInstanceId,
    parent_producto_id: parent.id,
    parent_nombre: parent.nombre,
    es_grupo_menu_dia: Boolean(parent.es_grupo_menu_dia),
    modo_precio: resolveModoPrecio(parent),
    status,
  };

  const payload: ComposerGeneratedItemPayload = {
    group_instance_id: groupInstanceId,
    producto_id: pricing.resolvedProductoId,
    codigo_producto: pricing.resolvedCodigo,
    nombre_producto: pricing.resolvedNombre,
    cantidad: Math.max(1, Math.floor(qty)),
    precio_unitario: pricing.precioUnitario,
    tarifa_impuesto: pricing.tarifaImpoconsumo,
    notas_comanda: formatGroupSelectionsNote(selections, manualNote),
    componentes_compuesto: serializeGroupInstanceComponentes(meta, selections),
  };

  if (status === 'COMPLETO') {
    return {
      nextState: {
        ...state,
        activeGroupProductId:
          state.rootTab === 'GRUPOS' ? null : state.activeGroupProductId,
        activeGroupInstanceId: null,
        activeCategoryId:
          state.rootTab === 'GRUPOS'
            ? null
            : starterGroup?.id ?? sortedGroups[0]?.id ?? null,
        manualBacktrackActive: false,
      },
      mutation: {
        type: 'INSERT_ITEMS',
        items: [payload],
      },
    };
  }

  const nextMissing = findFirstMissingMandatoryGroup(parent, selections);
  return {
    nextState: {
      ...state,
      activeGroupInstanceId: groupInstanceId,
      activeCategoryId: nextMissing?.id ?? sortedGroups[0]?.id ?? null,
      queueInstanceIds: [...state.queueInstanceIds, groupInstanceId],
      manualBacktrackActive: false,
    },
    mutation: {
      type: 'INSERT_ITEMS',
      items: [payload],
    },
  };
}

export function applyComposerBatchEnqueue(
  params: ComposerBatchParams,
): ComposerTransitionResult {
  const {
    state,
    parent,
    qty,
    catalogById,
    initialSelection,
    generateInstanceId = defaultGenerateInstanceId,
    manualNote,
  } = params;

  const sortedGroups = getSortedGroups(parent);
  const starterGroup =
    resolveModoPrecio(parent) === 'PRECIO_OPCION_PRINCIPAL'
      ? getPrincipalGroup(parent) ?? sortedGroups[0]
      : sortedGroups[0];

  const baseSelections: GroupSelectionEntry[] = initialSelection
    ? [buildGroupSelectionEntry(initialSelection.grupo, initialSelection.opcion, catalogById)]
    : [];

  const status = computeInstanceStatus(parent, baseSelections);
  const pricing = computeGroupInstancePricing(parent, baseSelections, catalogById);
  const notasComanda = formatGroupSelectionsNote(baseSelections, manualNote);

  const generatedItems: ComposerGeneratedItemPayload[] = [];
  const generatedIds: string[] = [];

  for (let i = 0; i < qty; i += 1) {
    const groupInstanceId = generateInstanceId();
    generatedIds.push(groupInstanceId);

    const meta: GroupInstanceMeta = {
      group_instance_id: groupInstanceId,
      parent_producto_id: parent.id,
      parent_nombre: parent.nombre,
      es_grupo_menu_dia: Boolean(parent.es_grupo_menu_dia),
      modo_precio: resolveModoPrecio(parent),
      status,
    };

    generatedItems.push({
      group_instance_id: groupInstanceId,
      producto_id: pricing.resolvedProductoId,
      codigo_producto: pricing.resolvedCodigo,
      nombre_producto: pricing.resolvedNombre,
      cantidad: 1,
      precio_unitario: pricing.precioUnitario,
      tarifa_impuesto: pricing.tarifaImpoconsumo,
      notas_comanda: notasComanda,
      componentes_compuesto: serializeGroupInstanceComponentes(meta, baseSelections),
    });
  }

  const rootTab: PosRootCatalogTab = parent.es_grupo_menu_dia ? 'MENU_DEL_DIA' : 'GRUPOS';

  if (status === 'COMPLETO') {
    return {
      nextState: {
        ...state,
        rootTab,
        activeGroupProductId: parent.id,
        activeGroupInstanceId: null,
        activeCategoryId: starterGroup?.id ?? sortedGroups[0]?.id ?? null,
        manualBacktrackActive: false,
      },
      mutation: {
        type: 'INSERT_ITEMS',
        items: generatedItems,
      },
    };
  }

  const nextMissing = findFirstMissingMandatoryGroup(parent, baseSelections);
  const nextQueue = [...state.queueInstanceIds, ...generatedIds];

  return {
    nextState: {
      ...state,
      rootTab,
      activeGroupProductId: parent.id,
      activeGroupInstanceId: generatedIds[0] ?? null,
      activeCategoryId: nextMissing?.id ?? sortedGroups[0]?.id ?? null,
      queueInstanceIds: nextQueue,
      manualBacktrackActive: false,
    },
    mutation: {
      type: 'INSERT_ITEMS',
      items: generatedItems,
    },
  };
}

export function focusGroupInstanceFromTicket(
  state: GroupComposerState,
  item: PosOrdenItem,
  catalog: ReadonlyArray<ProductoVenta>,
): GroupComposerState {
  if (item.estado_comanda !== 'PENDIENTE') {
    return state;
  }

  const parsed = deserializeGroupInstanceFromItem(item);
  if (!parsed) {
    return state;
  }

  const parent = catalog.find((p) => p.id === parsed.meta.parent_producto_id);
  if (!parent) {
    return state;
  }

  const sortedGroups = getSortedGroups(parent);
  const nextMissing = findFirstMissingMandatoryGroup(parent, parsed.selections);
  const rootTab: PosRootCatalogTab = parent.es_grupo_menu_dia ? 'MENU_DEL_DIA' : 'GRUPOS';

  return {
    ...state,
    rootTab,
    activeGroupProductId: parent.id,
    activeGroupInstanceId: parsed.meta.group_instance_id,
    activeCategoryId: nextMissing?.id ?? sortedGroups[0]?.id ?? null,
    manualBacktrackActive: parsed.meta.status === 'COMPLETO',
  };
}

export function findIncompletePendingGroupInstances(
  items: ReadonlyArray<PosOrdenItem>,
  catalogById: ReadonlyMap<string, ProductoVenta>,
): PendingGroupInstanceSummary[] {
  const result: PendingGroupInstanceSummary[] = [];

  for (const item of items) {
    if (item.estado_comanda !== 'PENDIENTE') continue;
    const parsed = deserializeGroupInstanceFromItem(item);
    if (!parsed || parsed.meta.status !== 'EN_CONSTRUCCION') continue;

    const parent = catalogById.get(parsed.meta.parent_producto_id);
    const missingGroupNames: string[] = [];

    if (parent) {
      const selectedGroupIds = new Set(parsed.selections.map((s) => s.grupo_id));
      for (const g of getSortedGroups(parent)) {
        const isMandatory = g.obligatorio || (g.min_selecciones ?? 0) > 0;
        if (isMandatory && !selectedGroupIds.has(g.id)) {
          missingGroupNames.push(g.nombre);
        }
      }
    }

    result.push({ item, parsed, missingGroupNames });
  }

  return result;
}

export function promoteIncompleteGroupInstancesToComplete(
  items: ReadonlyArray<PosOrdenItem>,
): PromotedGroupItemUpdate[] {
  const updates: PromotedGroupItemUpdate[] = [];

  for (const item of items) {
    if (item.estado_comanda !== 'PENDIENTE') continue;
    const parsed = deserializeGroupInstanceFromItem(item);
    if (!parsed || parsed.meta.status !== 'EN_CONSTRUCCION') continue;

    const promotedMeta: GroupInstanceMeta = {
      ...parsed.meta,
      status: 'COMPLETO',
    };

    updates.push({
      item_id: item.id,
      group_instance_id: parsed.meta.group_instance_id,
      componentes_compuesto: serializeGroupInstanceComponentes(
        promotedMeta,
        parsed.selections,
      ),
    });
  }

  return updates;
}

export interface ReconcileComposerContext {
  activeOrderId: string | null;
  prevOrderId?: string | null;
  activeWaiterKey?: string | null;
  prevWaiterKey?: string | null;
  pendingGroupItems: ReadonlyArray<PosOrdenItem>;
  orderFinalizedOrRemoved?: boolean;
  isOptimisticOrderPromotion?: boolean;
  parentProduct?: ProductoVenta | null;
}

/**
 * Reconcilia de forma determinística el estado del compositor de Grupos y Menú del Día
 * cuando cambia la orden, cambia el mesero activo, la orden se comanda/factura/anula,
 * o el grupo en edición se queda con 0 ítems pendientes tras anulación o snapshot `:4545`.
 */
export function reconcileComposerStateWithPendingItems(
  prevState: GroupComposerState,
  ctx: ReconcileComposerContext,
): GroupComposerState {
  const {
    activeOrderId,
    prevOrderId,
    activeWaiterKey,
    prevWaiterKey,
    pendingGroupItems,
    orderFinalizedOrRemoved = false,
    isOptimisticOrderPromotion = false,
    parentProduct = null,
  } = ctx;

  if (orderFinalizedOrRemoved) {
    return createInitialGroupComposerState('TODAS');
  }

  const waiterChanged =
    prevWaiterKey !== undefined &&
    activeWaiterKey !== undefined &&
    prevWaiterKey !== activeWaiterKey;
  if (waiterChanged) {
    return createInitialGroupComposerState('TODAS');
  }

  const pendingInstanceIds = new Set<string>();
  for (const it of pendingGroupItems) {
    if (it.estado_comanda !== 'PENDIENTE') continue;
    const parsed = deserializeGroupInstanceFromItem(it);
    if (parsed?.meta.group_instance_id) {
      pendingInstanceIds.add(parsed.meta.group_instance_id);
    }
  }

  const orderChanged =
    prevOrderId !== undefined &&
    prevOrderId !== activeOrderId &&
    !isOptimisticOrderPromotion;

  if (orderChanged) {
    // Preserve in-flight creation when auto-creating a ticket (null -> newOrderId) matching pending items
    if (prevOrderId === null && activeOrderId !== null) {
      const queueSet = new Set(prevState.queueInstanceIds);
      const matchesNewTicket = Array.from(pendingInstanceIds).some(
        (id) => id === prevState.activeGroupInstanceId || queueSet.has(id),
      );
      if (matchesNewTicket) {
        return prevState;
      }
    }
    return createInitialGroupComposerState('TODAS');
  }

  const hadTrackedGroup =
    prevState.activeGroupInstanceId !== null || prevState.queueInstanceIds.length > 0;
  const nextQueue = prevState.queueInstanceIds.filter((id) => pendingInstanceIds.has(id));
  const activeStillExists =
    prevState.activeGroupInstanceId !== null &&
    pendingInstanceIds.has(prevState.activeGroupInstanceId);

  if (
    nextQueue.length === prevState.queueInstanceIds.length &&
    (prevState.activeGroupInstanceId === null || activeStillExists)
  ) {
    return prevState;
  }

  const nextActive = activeStillExists
    ? prevState.activeGroupInstanceId
    : (nextQueue[0] ?? null);

  // If the group being edited drops to 0 pending items after removal / snapshot :4545, reset cleanly to TODAS
  if (hadTrackedGroup && !nextActive && nextQueue.length === 0) {
    return createInitialGroupComposerState('TODAS');
  }

  const starterId = parentProduct
    ? (getPrincipalGroup(parentProduct)?.id ?? getSortedGroups(parentProduct)[0]?.id ?? null)
    : prevState.activeCategoryId;

  return {
    ...prevState,
    queueInstanceIds: nextQueue,
    activeGroupInstanceId: nextActive,
    activeCategoryId: nextActive ? prevState.activeCategoryId : starterId,
    manualBacktrackActive: nextActive ? prevState.manualBacktrackActive : false,
  };
}

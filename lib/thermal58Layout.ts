/**
 * Motor de maquetación estricta para tirillas térmicas de 58 mm (32 columnas)
 * y 80 mm (42 columnas), garantizando cero desbordes horizontales.
 */

export function getPaperCols(anchoTicketMm?: 80 | 58 | number | null): number {
  return anchoTicketMm === 80 ? 42 : 32;
}

export function sepLine(cols = 32, char: '-' | '=' = '-'): string {
  return char.repeat(Math.max(8, cols));
}

export function wrapWords(text: string, cols = 32, indent = ''): string[] {
  const clean = String(text || '').replace(/\s+/g, ' ').trim();
  if (!clean) return [];
  const maxWidth = Math.max(8, cols - indent.length);
  const words = clean.split(' ');
  const out: string[] = [];
  let current = '';

  for (const word of words) {
    if (word.length > maxWidth) {
      if (current) {
        out.push(indent + current);
        current = '';
      }
      for (let i = 0; i < word.length; i += maxWidth) {
        out.push(indent + word.slice(i, i + maxWidth));
      }
      continue;
    }
    const candidate = current ? `${current} ${word}` : word;
    if (candidate.length <= maxWidth) {
      current = candidate;
    } else {
      if (current) out.push(indent + current);
      current = word;
    }
  }
  if (current) out.push(indent + current);
  return out;
}

export function centerWrapped(text: string, cols = 32): string[] {
  return wrapWords(text, cols).map((line) => {
    const pad = Math.max(0, Math.floor((cols - line.length) / 2));
    return ' '.repeat(pad) + line;
  });
}

export function kvRow(label: string, value: string, cols = 32): string[] {
  const cleanLabel = String(label || '').trim();
  const cleanVal = String(value || '').trim();
  if (!cleanVal) return wrapWords(cleanLabel, cols);

  if (cleanLabel.length + 1 + cleanVal.length <= cols) {
    const spaces = cols - cleanLabel.length - cleanVal.length;
    return [`${cleanLabel}${' '.repeat(spaces)}${cleanVal}`];
  }

  const labelLines = wrapWords(cleanLabel, cols);
  if (cleanVal.length <= cols) {
    const pad = cols - cleanVal.length;
    return [...labelLines, `${' '.repeat(pad)}${cleanVal}`];
  }
  return [...labelLines, ...wrapWords(cleanVal, cols)];
}

export function itemRow58(
  qty: number | string,
  name: string,
  totalStr: string,
  cols = 32,
  opts?: { hidePrices?: boolean }
): string[] {
  const qtyTag = `${qty}x `;
  const cleanName = String(name || '').replace(/\s+/g, ' ').trim();
  if (opts?.hidePrices) {
    return wrapWords(`${qtyTag}${cleanName}`, cols);
  }

  const cleanTotal = String(totalStr || '').trim();
  const rightWidth = Math.min(cols - 6, cleanTotal.length + 1);
  const leftWidth = Math.max(10, cols - rightWidth);
  const wrappedName = wrapWords(`${qtyTag}${cleanName}`, leftWidth);
  if (wrappedName.length === 0) return kvRow(qtyTag, cleanTotal, cols);

  const out: string[] = [];
  for (let i = 0; i < wrappedName.length; i += 1) {
    const line = wrappedName[i];
    if (i === wrappedName.length - 1) {
      const gap = Math.max(1, cols - line.length - cleanTotal.length);
      if (line.length + gap + cleanTotal.length <= cols) {
        out.push(`${line}${' '.repeat(gap)}${cleanTotal}`);
      } else {
        out.push(line);
        out.push(`${' '.repeat(Math.max(0, cols - cleanTotal.length))}${cleanTotal}`);
      }
    } else {
      out.push(line);
    }
  }
  return out;
}

export interface ThermalComponenteInput {
  grupo: string;
  opcion: string;
  grupo_orden?: number;
  precio_adicional?: number;
  group_instance_id?: string;
  es_grupo_menu_dia?: boolean;
  modo_precio?: string;
  status?: string;
  parent_nombre?: string;
}

export interface ThermalTicketItemInput {
  cantidad: number;
  nombre: string;
  subtotal: number;
  notas?: string | null;
  devuelto?: boolean;
  componentesCompuesto?: ThermalComponenteInput[] | null;
}

type ThermalMenuRole = 'PROTEINA' | 'PRINCIPIO' | 'SOPA' | 'LLEVAR';

const THERMAL_ROLE_ORDER: Record<ThermalMenuRole, number> = {
  PROTEINA: 1,
  PRINCIPIO: 2,
  SOPA: 3,
  LLEVAR: 4,
};

const INTERNAL_COMPONENT_GROUPS = new Set([
  '__GROUP_META__',
  'ORIGEN',
  'MENU_GRUPO',
  'MENU_ROL',
]);

function extractThermalManualNote(notas?: string | null): string {
  const raw = String(notas || '').trim();
  if (!raw) return '';
  return raw.replace(/^\[[^\]]*\]\s*(?:·\s*)?/, '').trim();
}

function getStructuredSelections(
  componentes?: ThermalComponenteInput[] | null
): ThermalComponenteInput[] {
  if (!Array.isArray(componentes)) return [];
  return componentes
    .filter((c) => Boolean(c) && !INTERNAL_COMPONENT_GROUPS.has(String(c.grupo || '')))
    .sort((a, b) => (a.grupo_orden ?? 0) - (b.grupo_orden ?? 0));
}

function parseThermalMenuMeta(it: ThermalTicketItemInput): {
  isUnifiedGroup: boolean;
  isMenuDia: boolean;
  menuGroupId: string | null;
  menuRole: ThermalMenuRole | null;
} {
  const list = Array.isArray(it.componentesCompuesto) ? it.componentesCompuesto : [];
  const groupMeta = list.find((c) => c?.grupo === '__GROUP_META__');
  if (groupMeta) {
    const isMenuDia = Boolean(groupMeta.es_grupo_menu_dia);
    return {
      isUnifiedGroup: true,
      isMenuDia,
      menuGroupId: isMenuDia ? groupMeta.group_instance_id || null : null,
      menuRole: isMenuDia ? 'PROTEINA' : null,
    };
  }

  const hasOrigen = list.some((c) => c?.grupo === 'ORIGEN' && c?.opcion === 'MENU_DIA');
  const legacyPrefix = String(it.nombre || '').startsWith('Menú del Día · ');
  const groupId = list.find((c) => c?.grupo === 'MENU_GRUPO' && Boolean(c?.opcion))?.opcion || null;
  const rawRole = String(
    list.find((c) => c?.grupo === 'MENU_ROL' && Boolean(c?.opcion))?.opcion || ''
  ).toUpperCase();
  const menuRole: ThermalMenuRole | null =
    rawRole === 'PROTEINA' || rawRole === 'PRINCIPIO' || rawRole === 'SOPA' || rawRole === 'LLEVAR'
      ? (rawRole as ThermalMenuRole)
      : null;

  return {
    isUnifiedGroup: false,
    isMenuDia: hasOrigen || legacyPrefix || Boolean(groupId),
    menuGroupId: groupId,
    menuRole,
  };
}

/**
 * Formatea los ítems del ticket o comanda agrupando bloques de Menú del Día
 * con el TAG [MENÚ DEL DÍA] y omitiendo el valor en líneas $0 del menú.
 */
export function formatThermalItemsBlock58(
  items: ThermalTicketItemInput[],
  cols = 32,
  opts?: { isComanda?: boolean }
): string[] {
  const isComanda = Boolean(opts?.isComanda);
  const groupsById = new Map<string, ThermalTicketItemInput[]>();
  const sequenceByGroup = new Map<string, number>();
  let nextSeq = 1;

  const resolveMenuKey = (
    it: ThermalTicketItemInput,
    meta: ReturnType<typeof parseThermalMenuMeta>,
    idx: number
  ): string | null => {
    if (meta.menuGroupId) return meta.menuGroupId;
    if (meta.isUnifiedGroup && meta.isMenuDia) return `__unified_menu_${idx}`;
    return null;
  };

  items.forEach((it, idx) => {
    const meta = parseThermalMenuMeta(it);
    const key = resolveMenuKey(it, meta, idx);
    if (key) {
      if (!groupsById.has(key)) {
        groupsById.set(key, []);
        sequenceByGroup.set(key, nextSeq++);
      }
      groupsById.get(key)!.push(it);
    }
  });

  const totalGroups = sequenceByGroup.size;
  const emittedGroups = new Set<string>();
  const lines: string[] = [];

  const renderStructuredSelectionsAndNotes = (it: ThermalTicketItemInput) => {
    const selections = getStructuredSelections(it.componentesCompuesto);
    for (const sel of selections) {
      const recargo = Math.max(0, Math.round(Number(sel.precio_adicional ?? 0)));
      const rawOpcion = String(sel.opcion || '');
      const cleanOpcion = isComanda
        ? rawOpcion.replace(/\s*\(\s*\+\s*\$[\d.,]+\s*\)/g, '').trim()
        : rawOpcion;
      const recargoSuffix =
        !isComanda && recargo > 0 ? ` (+$${recargo.toLocaleString('es-CO')})` : '';
      lines.push(...wrapWords(`+ ${sel.grupo}: ${cleanOpcion}${recargoSuffix}`, cols, '  '));
    }

    if (it.devuelto) {
      lines.push(...wrapWords('* (COMANDADO - DEVUELTO)', cols, '  '));
    }

    const noteToPrint =
      selections.length > 0 ? extractThermalManualNote(it.notas) : String(it.notas || '').trim();
    if (noteToPrint) {
      lines.push(...wrapWords(`* ${noteToPrint}`, cols, '  '));
    }
  };

  const renderSingleItem = (
    it: ThermalTicketItemInput,
    isMenuDia: boolean,
    isMenuChild: boolean,
    isUnifiedGroup = false
  ) => {
    const displaySub = it.devuelto ? 0 : Math.round(Number(it.subtotal || 0));
    const totalStr = `$${displaySub.toLocaleString('es-CO')}`;
    const hidePrices = isComanda || ((isUnifiedGroup || isMenuDia) && displaySub === 0);
    const cleanName = String(it.nombre || '').replace(/^Menú del Día · /, '');
    const displayName = isMenuChild ? `+ ${cleanName}` : cleanName;

    if (isMenuChild && hidePrices) {
      lines.push(...wrapWords(`  + ${it.cantidad}x ${cleanName}`, cols, '  '));
    } else {
      lines.push(...itemRow58(it.cantidad, displayName, totalStr, cols, { hidePrices }));
    }

    renderStructuredSelectionsAndNotes(it);
  };

  items.forEach((it, idx) => {
    const meta = parseThermalMenuMeta(it);
    const key = resolveMenuKey(it, meta, idx);

    if (!key) {
      if (meta.isMenuDia) {
        lines.push('[MENÚ DEL DÍA]');
      }
      renderSingleItem(it, meta.isMenuDia, false, meta.isUnifiedGroup);
      return;
    }

    if (emittedGroups.has(key)) return;
    emittedGroups.add(key);

    const seq = sequenceByGroup.get(key) ?? 1;
    lines.push(totalGroups > 1 ? `[MENÚ DEL DÍA #${seq}]` : '[MENÚ DEL DÍA]');

    const groupItems = [...(groupsById.get(key) || [])].sort((a, b) => {
      const ra = parseThermalMenuMeta(a).menuRole;
      const rb = parseThermalMenuMeta(b).menuRole;
      const wa = ra ? THERMAL_ROLE_ORDER[ra] : 99;
      const wb = rb ? THERMAL_ROLE_ORDER[rb] : 99;
      return wa - wb;
    });

    for (const git of groupItems) {
      const gmeta = parseThermalMenuMeta(git);
      const isChild = !gmeta.isUnifiedGroup && gmeta.menuRole !== null && gmeta.menuRole !== 'PROTEINA';
      renderSingleItem(git, true, isChild, gmeta.isUnifiedGroup);
    }
  });

  return lines;
}

export function enforceCols(lines: string[], cols = 32): string {
  const fitted: string[] = [];
  for (const raw of lines) {
    if (raw === '') {
      fitted.push('');
      continue;
    }
    if (raw.length <= cols) {
      fitted.push(raw);
    } else {
      for (let i = 0; i < raw.length; i += cols) {
        fitted.push(raw.slice(i, i + cols));
      }
    }
  }
  fitted.push('\n\n\n');
  return fitted.join('\n');
}

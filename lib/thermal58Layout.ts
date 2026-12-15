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

export interface ThermalTicketItemInput {
  cantidad: number;
  nombre: string;
  subtotal: number;
  notas?: string | null;
  devuelto?: boolean;
  componentesCompuesto?: Array<{ grupo: string; opcion: string }> | null;
}

type ThermalMenuRole = 'PROTEINA' | 'PRINCIPIO' | 'SOPA' | 'LLEVAR';

const THERMAL_ROLE_ORDER: Record<ThermalMenuRole, number> = {
  PROTEINA: 1,
  PRINCIPIO: 2,
  SOPA: 3,
  LLEVAR: 4,
};

function parseThermalMenuMeta(it: ThermalTicketItemInput): {
  isMenuDia: boolean;
  menuGroupId: string | null;
  menuRole: ThermalMenuRole | null;
} {
  const list = Array.isArray(it.componentesCompuesto) ? it.componentesCompuesto : [];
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

  for (const it of items) {
    const meta = parseThermalMenuMeta(it);
    if (meta.menuGroupId) {
      if (!groupsById.has(meta.menuGroupId)) {
        groupsById.set(meta.menuGroupId, []);
        sequenceByGroup.set(meta.menuGroupId, nextSeq++);
      }
      groupsById.get(meta.menuGroupId)!.push(it);
    }
  }

  const totalGroups = sequenceByGroup.size;
  const emittedGroups = new Set<string>();
  const lines: string[] = [];

  const renderSingleItem = (
    it: ThermalTicketItemInput,
    isMenuDia: boolean,
    isMenuChild: boolean
  ) => {
    const displaySub = it.devuelto ? 0 : Math.round(Number(it.subtotal || 0));
    const totalStr = `$${displaySub.toLocaleString('es-CO')}`;
    const hidePrices = (isComanda && displaySub === 0) || (isMenuDia && displaySub === 0);
    const cleanName = String(it.nombre || '').replace(/^Menú del Día · /, '');
    const displayName = isMenuChild ? `+ ${cleanName}` : cleanName;

    if (isMenuChild && hidePrices) {
      lines.push(...wrapWords(`  + ${it.cantidad}x ${cleanName}`, cols));
    } else {
      lines.push(...itemRow58(it.cantidad, displayName, totalStr, cols, { hidePrices }));
    }

    if (it.devuelto) {
      lines.push(...wrapWords('* (COMANDADO - DEVUELTO)', cols, '  '));
    }
    if (it.notas) {
      lines.push(...wrapWords(`* ${it.notas}`, cols, '  '));
    }
  };

  for (const it of items) {
    const meta = parseThermalMenuMeta(it);
    if (!meta.menuGroupId) {
      if (meta.isMenuDia) {
        lines.push('[MENÚ DEL DÍA]');
      }
      renderSingleItem(it, meta.isMenuDia, false);
      continue;
    }

    if (emittedGroups.has(meta.menuGroupId)) continue;
    emittedGroups.add(meta.menuGroupId);

    const seq = sequenceByGroup.get(meta.menuGroupId) ?? 1;
    lines.push(totalGroups > 1 ? `[MENÚ DEL DÍA #${seq}]` : '[MENÚ DEL DÍA]');

    const groupItems = [...(groupsById.get(meta.menuGroupId) || [])].sort((a, b) => {
      const ra = parseThermalMenuMeta(a).menuRole;
      const rb = parseThermalMenuMeta(b).menuRole;
      const wa = ra ? THERMAL_ROLE_ORDER[ra] : 99;
      const wb = rb ? THERMAL_ROLE_ORDER[rb] : 99;
      return wa - wb;
    });

    for (const git of groupItems) {
      const gmeta = parseThermalMenuMeta(git);
      const isChild = gmeta.menuRole !== null && gmeta.menuRole !== 'PROTEINA';
      renderSingleItem(git, true, isChild);
    }
  }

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

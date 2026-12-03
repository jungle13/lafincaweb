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

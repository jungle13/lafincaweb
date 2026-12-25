/**
 * Utilidades puras de etiquetas de subcuentas divididas (`[SPLIT-PARENT:<id>]`).
 * Módulo hoja sin imports para evitar ciclos entre `posOptimisticEngine` y `posSplitBillingEngine`.
 */

export const SPLIT_PARENT_TAG_REGEX = /\[SPLIT-PARENT:([0-9a-fA-F-]{8,64})\]/i;

export function stripSplitParentTag(observaciones?: string | null): string {
  const raw = String(observaciones ?? '');
  if (!raw) return '';
  return raw
    .replace(new RegExp(SPLIT_PARENT_TAG_REGEX.source, 'gi'), '')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

export function extractSplitParentOrderId(observaciones?: string | null): string | null {
  const raw = String(observaciones ?? '');
  if (!raw) return null;
  const match = raw.match(SPLIT_PARENT_TAG_REGEX);
  return match && match[1] ? match[1].trim() : null;
}

export function buildSplitChildObservaciones(
  parentOrdenId: string,
  rawNota?: string | null
): string {
  const cleanParentId = String(parentOrdenId || '').trim();
  const cleanNota = stripSplitParentTag(rawNota);
  const tag = cleanParentId ? `[SPLIT-PARENT:${cleanParentId}]` : '';
  if (!tag) return cleanNota;
  return cleanNota ? `${tag} ${cleanNota}` : tag;
}

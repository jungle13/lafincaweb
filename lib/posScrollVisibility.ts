export interface EnsureElementVisibleOptions {
  behavior?: ScrollBehavior;
  marginPx?: number;
}

const DEFAULT_MARGIN_PX = 8;

function isVerticallyScrollableOverflow(overflowY: string | undefined | null): boolean {
  if (!overflowY) return false;
  return overflowY === 'auto' || overflowY === 'scroll' || overflowY === 'overlay';
}

/**
 * Encuentra el ancestro más cercano con scroll vertical explícito (`overflow-y: auto | scroll`).
 */
export function findNearestVerticalScrollContainer(el: HTMLElement): HTMLElement | null {
  if (typeof window === 'undefined' || typeof window.getComputedStyle !== 'function') {
    return null;
  }
  let parent = el.parentElement;
  while (parent) {
    const style = window.getComputedStyle(parent);
    if (isVerticallyScrollableOverflow(style.overflowY)) {
      return parent;
    }
    parent = parent.parentElement;
  }
  return null;
}

/**
 * Asegura que `el` quede completamente visible dentro de su contenedor con scroll vertical.
 * Solo ajusta `scrollTop` cuando el elemento está total o parcialmente recortado arriba o abajo,
 * evitando saltos innecesarios cuando ya se ve completo.
 */
export function ensureElementVisibleInScrollContainer(
  el: HTMLElement | null | undefined,
  options?: EnsureElementVisibleOptions
): boolean {
  if (!el) return false;

  const behavior: ScrollBehavior = options?.behavior ?? 'smooth';
  const marginPx =
    typeof options?.marginPx === 'number' && Number.isFinite(options.marginPx)
      ? Math.max(0, options.marginPx)
      : DEFAULT_MARGIN_PX;

  const container = findNearestVerticalScrollContainer(el);
  if (!container) {
    if (typeof el.scrollIntoView === 'function') {
      el.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior });
      return true;
    }
    return false;
  }

  const elRect = el.getBoundingClientRect();
  const containerRect = container.getBoundingClientRect();

  // Evita cálculos inválidos si el elemento o contenedor no están montados en layout.
  if (containerRect.height <= 0 && elRect.height <= 0) {
    return false;
  }

  const visibleTop = containerRect.top + marginPx;
  const visibleBottom = containerRect.bottom - marginPx;

  let nextScrollTop: number | null = null;

  if (elRect.top < visibleTop) {
    nextScrollTop = container.scrollTop - (visibleTop - elRect.top);
  } else if (elRect.bottom > visibleBottom) {
    nextScrollTop = container.scrollTop + (elRect.bottom - visibleBottom);
  }

  if (nextScrollTop === null) {
    return false;
  }

  const maxScrollTop = Math.max(0, container.scrollHeight - container.clientHeight);
  const clampedScrollTop =
    maxScrollTop > 0 ? Math.max(0, Math.min(maxScrollTop, nextScrollTop)) : Math.max(0, nextScrollTop);

  if (typeof container.scrollTo === 'function') {
    container.scrollTo({ top: clampedScrollTop, behavior });
  } else {
    container.scrollTop = clampedScrollTop;
  }
  return true;
}

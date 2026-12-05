/**
 * Motor Modular Universal de Navegación Espacial 2D por Teclado con Pila LIFO.
 * - Garantiza que solo el modal, dropdown o módulo en el tope de la pila reciba flechas, Enter y Escape.
 * - Calcula vecinos espaciales por coordenadas reales (getBoundingClientRect) entre inputs, selects,
 *   checkboxes y botones, respetando el cursor dentro de inputs de texto.
 */

export type SpatialDirection = 'UP' | 'DOWN' | 'LEFT' | 'RIGHT';

export interface NavLayerEntry {
  id: string;
  priority: number;
}

const navLayerStack: NavLayerEntry[] = [];
let layerSeq = 1;

export function createNavLayerId(prefix = 'layer'): string {
  layerSeq += 1;
  return `${prefix}-${layerSeq}`;
}

export function registerNavLayer(id: string, priority = 10): void {
  const existingIdx = navLayerStack.findIndex((l) => l.id === id);
  if (existingIdx >= 0) {
    navLayerStack.splice(existingIdx, 1);
  }
  navLayerStack.push({ id, priority });
  navLayerStack.sort((a, b) => a.priority - b.priority);
}

export function unregisterNavLayer(id: string): void {
  const idx = navLayerStack.findIndex((l) => l.id === id);
  if (idx >= 0) {
    navLayerStack.splice(idx, 1);
  }
}

export function getTopmostNavLayerId(): string | null {
  if (navLayerStack.length === 0) return null;
  return navLayerStack[navLayerStack.length - 1].id;
}

export function isTopmostNavLayer(id: string): boolean {
  return getTopmostNavLayerId() === id;
}

export function hasActiveModalNavLayer(): boolean {
  return navLayerStack.some((l) => l.priority >= 10);
}

export function clearAllNavLayersForTest(): void {
  navLayerStack.length = 0;
}

const FOCUSABLE_SELECTOR = [
  'button:not([disabled]):not([data-nav-skip="true"])',
  'input:not([disabled]):not([type="hidden"]):not([data-nav-skip="true"])',
  'select:not([disabled]):not([data-nav-skip="true"])',
  'textarea:not([disabled]):not([data-nav-skip="true"])',
  'a[href]:not([data-nav-skip="true"])',
  '[tabindex]:not([tabindex="-1"]):not([disabled]):not([data-nav-skip="true"])',
].join(', ');

export function getFocusableElementsInContainer(container: HTMLElement): HTMLElement[] {
  const nodes = Array.from(container.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR));
  return nodes.filter((el) => {
    if (el.getAttribute('aria-hidden') === 'true') return false;
    const style = typeof window !== 'undefined' ? window.getComputedStyle(el) : null;
    if (style && (style.display === 'none' || style.visibility === 'hidden')) return false;
    const rect = el.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0;
  });
}

export function shouldArrowMoveSpatiallyFromInput(
  el: HTMLElement | null,
  key: 'ArrowUp' | 'ArrowDown' | 'ArrowLeft' | 'ArrowRight'
): boolean {
  if (!el) return true;
  const tag = el.tagName;
  if (tag === 'TEXTAREA') {
    if (key === 'ArrowUp' || key === 'ArrowDown') {
      const ta = el as HTMLTextAreaElement;
      return ta.value.indexOf('\n') === -1;
    }
    const ta = el as HTMLTextAreaElement;
    const pos = ta.selectionStart ?? 0;
    const end = ta.selectionEnd ?? 0;
    if (key === 'ArrowLeft') return pos === 0 && end === 0;
    if (key === 'ArrowRight') return pos >= ta.value.length && end >= ta.value.length;
    return false;
  }
  if (tag === 'SELECT') {
    // Up/Down en select nativo cambian opciones; Left/Right saltan a controles laterales
    return key === 'ArrowLeft' || key === 'ArrowRight';
  }
  if (tag === 'INPUT') {
    const inp = el as HTMLInputElement;
    const t = (inp.type || 'text').toLowerCase();
    if (t === 'checkbox' || t === 'radio' || t === 'button' || t === 'submit') {
      return true;
    }
    if (key === 'ArrowUp' || key === 'ArrowDown') {
      return true;
    }
    // En inputs de texto/número, permitir mover el cursor y saltar al llegar al borde
    try {
      if (t === 'number') {
        return true;
      }
      const val = inp.value || '';
      const start = inp.selectionStart ?? 0;
      const end = inp.selectionEnd ?? 0;
      if (key === 'ArrowLeft') return start === 0 && end === 0;
      if (key === 'ArrowRight') return start >= val.length && end >= val.length;
    } catch {
      return true;
    }
  }
  return true;
}

export interface RectLike {
  left: number;
  right: number;
  top: number;
  bottom: number;
  width: number;
  height: number;
}

export function pickBestSpatialNeighbor<T extends { rect: RectLike }>(
  currentRect: RectLike,
  candidates: T[],
  direction: SpatialDirection
): T | null {
  const cx = currentRect.left + currentRect.width / 2;
  const cy = currentRect.top + currentRect.height / 2;

  let best: T | null = null;
  let bestScore = Number.POSITIVE_INFINITY;

  for (const cand of candidates) {
    const r = cand.rect;
    const tx = r.left + r.width / 2;
    const ty = r.top + r.height / 2;
    const dx = tx - cx;
    const dy = ty - cy;

    let valid = false;
    let primaryDist = 0;
    let secondaryDist = 0;

    if (direction === 'RIGHT') {
      valid = dx > 4;
      primaryDist = dx;
      secondaryDist = Math.abs(dy);
    } else if (direction === 'LEFT') {
      valid = dx < -4;
      primaryDist = -dx;
      secondaryDist = Math.abs(dy);
    } else if (direction === 'DOWN') {
      valid = dy > 4;
      primaryDist = dy;
      secondaryDist = Math.abs(dx);
    } else if (direction === 'UP') {
      valid = dy < -4;
      primaryDist = -dy;
      secondaryDist = Math.abs(dx);
    }

    if (!valid) continue;

    // Penalizar fuerte el desalineamiento perpendicular para mantener filas/columnas naturales
    const score = primaryDist + secondaryDist * 2.4;
    if (score < bestScore) {
      bestScore = score;
      best = cand;
    }
  }

  return best;
}

export function findNextSpatialTarget(
  container: HTMLElement,
  currentEl: HTMLElement | null,
  direction: SpatialDirection
): HTMLElement | null {
  const focusables = getFocusableElementsInContainer(container);
  if (focusables.length === 0) return null;
  if (!currentEl || !container.contains(currentEl)) {
    return focusables[0];
  }

  const curRect = currentEl.getBoundingClientRect();
  const others = focusables
    .filter((el) => el !== currentEl)
    .map((el) => ({ el, rect: el.getBoundingClientRect() }));

  const spatial = pickBestSpatialNeighbor(curRect, others, direction);
  if (spatial) return spatial.el;

  // Fallback secuencial limpio si está en un borde y presiona Down/Right o Up/Left
  const curIdx = focusables.indexOf(currentEl);
  if (curIdx >= 0) {
    if ((direction === 'DOWN' || direction === 'RIGHT') && curIdx < focusables.length - 1) {
      return focusables[curIdx + 1];
    }
    if ((direction === 'UP' || direction === 'LEFT') && curIdx > 0) {
      return focusables[curIdx - 1];
    }
  }
  return null;
}

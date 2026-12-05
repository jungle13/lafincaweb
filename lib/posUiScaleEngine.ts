import { isTauriDesktop, setDesktopUiZoom } from '@/lib/posHardwareBridge';
import type { ElianaPosConfig } from '@/lib/posConfig';

export const MIN_UI_SCALE_PCT = 70;
export const MAX_UI_SCALE_PCT = 140;
export const UI_SCALE_STEP_PCT = 5;

export function clampUiScalePct(pct: number): number {
  if (!Number.isFinite(pct)) return 100;
  return Math.max(MIN_UI_SCALE_PCT, Math.min(MAX_UI_SCALE_PCT, Math.round(pct)));
}

export function stepUiScalePct(currentPct: number, deltaSteps: number): number {
  return clampUiScalePct(currentPct + deltaSteps * UI_SCALE_STEP_PCT);
}

/**
 * Calcula la escala óptima automática según resolución del monitor para evitar
 * solapamientos o desbordes en pantallas pequeñas y mejorar legibilidad en 2K/4K.
 */
export function computeAutoUiScale(viewportWidth: number, viewportHeight = 900): number {
  const w = Number(viewportWidth) || 1366;
  const h = Number(viewportHeight) || 768;
  if (w <= 1024 || h <= 640) return 0.8;
  if (w <= 1180 || h <= 720) return 0.85;
  if (w <= 1280) return 0.9;
  if (w <= 1366) return 0.94;
  if (w >= 2400) return 1.12;
  if (w >= 2048) return 1.06;
  return 1.0;
}

export function resolveEffectiveUiScale(
  config: Pick<ElianaPosConfig, 'escalaInterfazModo' | 'escalaInterfazPct'>,
  viewportWidth: number,
  viewportHeight?: number
): number {
  if (config.escalaInterfazModo === 'MANUAL' && typeof config.escalaInterfazPct === 'number') {
    return clampUiScalePct(config.escalaInterfazPct) / 100;
  }
  return computeAutoUiScale(viewportWidth, viewportHeight);
}

export async function applyPosUiScale(scale: number): Promise<void> {
  if (typeof window === 'undefined' || typeof document === 'undefined') return;
  const clamped = Math.max(0.7, Math.min(1.4, Number(scale) || 1));
  if (isTauriDesktop()) {
    document.documentElement.style.zoom = '';
    const applied = await setDesktopUiZoom(clamped);
    if (applied) return;
  }
  document.documentElement.style.zoom = clamped === 1 ? '' : String(clamped);
}

export function applyShortcutsVisibilityAttr(showShortcuts: boolean): void {
  if (typeof document === 'undefined') return;
  if (showShortcuts) {
    document.documentElement.removeAttribute('data-hide-shortcuts');
  } else {
    document.documentElement.setAttribute('data-hide-shortcuts', 'true');
  }
}

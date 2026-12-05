'use client';

import React, { useEffect, useId, useRef } from 'react';
import {
  findNextSpatialTarget,
  getFocusableElementsInContainer,
  isTopmostNavLayer,
  registerNavLayer,
  shouldArrowMoveSpatiallyFromInput,
  unregisterNavLayer,
  type SpatialDirection,
} from '@/lib/elianaKeyboardNavEngine';

interface UseElianaNavLayerOptions {
  active: boolean;
  containerRef: React.RefObject<HTMLElement | null>;
  priority?: number;
  onEscape?: () => void;
  initialFocusRef?: React.RefObject<HTMLElement | null>;
  autoFocusOnOpen?: boolean;
  trapArrows?: boolean;
  handleEnterOnInputs?: boolean;
}

/**
 * Hook universal reutilizable para cualquier modal, dropdown o módulo.
 * Registra la capa en la pila LIFO global, aísla las teclas en la capa superior
 * y habilita navegación espacial 2D con flechas, Enter y Escape.
 */
export function useElianaNavLayer({
  active,
  containerRef,
  priority = 20,
  onEscape,
  initialFocusRef,
  autoFocusOnOpen = true,
  trapArrows = true,
  handleEnterOnInputs = false,
}: UseElianaNavLayerOptions) {
  const reactId = useId();
  const layerId = `eliana-nav-${reactId}`;
  const prevFocusRef = useRef<HTMLElement | null>(null);
  const onEscapeRef = useRef(onEscape);
  onEscapeRef.current = onEscape;

  useEffect(() => {
    if (!active) return;
    prevFocusRef.current =
      typeof document !== 'undefined' ? (document.activeElement as HTMLElement | null) : null;
    registerNavLayer(layerId, priority);

    let focusTimer: ReturnType<typeof setTimeout> | null = null;
    if (autoFocusOnOpen) {
      focusTimer = setTimeout(() => {
        if (!isTopmostNavLayer(layerId)) return;
        const container = containerRef.current;
        if (!container) return;
        if (initialFocusRef?.current && container.contains(initialFocusRef.current)) {
          initialFocusRef.current.focus();
          return;
        }
        const alreadyInside =
          document.activeElement && container.contains(document.activeElement);
        if (!alreadyInside) {
          const focusables = getFocusableElementsInContainer(container);
          const preferred =
            focusables.find((el) => el.tagName === 'INPUT' || el.tagName === 'SELECT') ||
            focusables[0];
          preferred?.focus();
        }
      }, 20);
    }

    const onKeyDown = (e: KeyboardEvent) => {
      if (!isTopmostNavLayer(layerId)) return;
      const container = containerRef.current;
      if (!container) return;

      if (e.key === 'Escape') {
        if (onEscapeRef.current) {
          e.preventDefault();
          e.stopImmediatePropagation();
          onEscapeRef.current();
        }
        return;
      }

      if (!trapArrows) return;

      const dirMap: Record<string, SpatialDirection> = {
        ArrowUp: 'UP',
        ArrowDown: 'DOWN',
        ArrowLeft: 'LEFT',
        ArrowRight: 'RIGHT',
      };
      const dir = dirMap[e.key];
      if (dir) {
        const activeEl = document.activeElement as HTMLElement | null;
        if (activeEl && container.contains(activeEl)) {
          if (
            !shouldArrowMoveSpatiallyFromInput(
              activeEl,
              e.key as 'ArrowUp' | 'ArrowDown' | 'ArrowLeft' | 'ArrowRight'
            )
          ) {
            return;
          }
        }
        const next = findNextSpatialTarget(
          container,
          activeEl && container.contains(activeEl) ? activeEl : null,
          dir
        );
        if (next) {
          e.preventDefault();
          e.stopImmediatePropagation();
          next.focus();
          next.scrollIntoView({ block: 'nearest', inline: 'nearest' });
        }
        return;
      }

      if (e.key === 'Enter' && handleEnterOnInputs) {
        const activeEl = document.activeElement as HTMLElement | null;
        if (activeEl && container.contains(activeEl) && activeEl.tagName === 'INPUT') {
          const inp = activeEl as HTMLInputElement;
          if (inp.type === 'checkbox' || inp.type === 'radio') {
            e.preventDefault();
            e.stopImmediatePropagation();
            inp.click();
            return;
          }
          const submitBtn = container.querySelector<HTMLElement>('[data-nav-submit="true"]:not([disabled])');
          if (submitBtn) {
            e.preventDefault();
            e.stopImmediatePropagation();
            submitBtn.click();
          }
        }
      }
    };

    window.addEventListener('keydown', onKeyDown, true);
    return () => {
      if (focusTimer) clearTimeout(focusTimer);
      window.removeEventListener('keydown', onKeyDown, true);
      unregisterNavLayer(layerId);
      const prev = prevFocusRef.current;
      if (prev && typeof document !== 'undefined' && document.contains(prev)) {
        try {
          prev.focus();
        } catch {
          // ignore unfocusable restored target
        }
      }
    };
  }, [active, autoFocusOnOpen, containerRef, handleEnterOnInputs, initialFocusRef, layerId, priority, trapArrows]);
}

interface ElianaModalScopeProps {
  open: boolean;
  onClose?: () => void;
  priority?: number;
  autoFocusOnOpen?: boolean;
  trapArrows?: boolean;
  handleEnterOnInputs?: boolean;
  className?: string;
  children: React.ReactNode;
}

export default function ElianaModalScope({
  open,
  onClose,
  priority = 20,
  autoFocusOnOpen = true,
  trapArrows = true,
  handleEnterOnInputs = false,
  className = '',
  children,
}: ElianaModalScopeProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);

  useElianaNavLayer({
    active: open,
    containerRef,
    priority,
    onEscape: onClose,
    autoFocusOnOpen,
    trapArrows,
    handleEnterOnInputs,
  });

  if (!open) return null;

  return (
    <div ref={containerRef} data-pos-modal="true" className={className}>
      {children}
    </div>
  );
}

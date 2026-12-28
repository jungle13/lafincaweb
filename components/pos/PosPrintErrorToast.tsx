'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Printer, RefreshCw, Trash2, X } from 'lucide-react';
import {
  POS_MUTE_PRINTER_ALERTS_KEY,
  type FailedPrintItem,
} from '@/hooks/pos/usePosShiftAndHardware';

export { POS_MUTE_PRINTER_ALERTS_KEY };

export const POS_PRINT_TOAST_AUTO_HIDE_MS = 6000;

/** Persiste la preferencia local para silenciar alertas automáticas de impresora en esta PC. */
export function writeMutePrinterAlertsPreference(
  muted: boolean,
  storage?: Pick<Storage, 'setItem' | 'removeItem'> | null
): void {
  const targetStorage = storage ?? (typeof window !== 'undefined' ? window.localStorage : null);
  if (!targetStorage) return;
  try {
    if (muted) {
      targetStorage.setItem(POS_MUTE_PRINTER_ALERTS_KEY, '1');
    } else {
      targetStorage.removeItem(POS_MUTE_PRINTER_ALERTS_KEY);
    }
  } catch {
    // Ignore storage errors (private mode / quota).
  }
}

export interface PosPrintErrorToastProps {
  failedPrints: FailedPrintItem[];
  visible: boolean;
  muted: boolean;
  retrying?: boolean;
  themeMode?: 'LIGHT' | 'DARK';
  onRetryAll: () => void | Promise<void>;
  onDiscardAll: () => void;
  onHide: () => void;
}

export function PosPrintErrorToast({
  failedPrints,
  visible,
  muted,
  retrying = false,
  themeMode = 'LIGHT',
  onRetryAll,
  onDiscardAll,
  onHide,
}: PosPrintErrorToastProps) {
  const [paused, setPaused] = useState(false);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const onHideRef = useRef(onHide);
  onHideRef.current = onHide;

  const isOpen = !muted && visible && failedPrints.length > 0;

  const clearTimer = useCallback(() => {
    if (timerRef.current) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  useEffect(() => {
    if (!isOpen || paused) {
      clearTimer();
      return clearTimer;
    }
    clearTimer();
    timerRef.current = setTimeout(() => {
      timerRef.current = null;
      onHideRef.current();
    }, POS_PRINT_TOAST_AUTO_HIDE_MS);
    return clearTimer;
  }, [isOpen, paused, failedPrints.length, clearTimer]);

  useEffect(() => {
    if (!isOpen) {
      setPaused(false);
    }
  }, [isOpen]);

  if (!isOpen) return null;

  const isDark = themeMode === 'DARK';
  const count = failedPrints.length;
  const firstError = failedPrints[0]?.error || 'No se pudo completar la impresión.';

  return (
    <div
      role="alert"
      aria-live="polite"
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
      onFocusCapture={() => setPaused(true)}
      onBlurCapture={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
          setPaused(false);
        }
      }}
      className={`fixed bottom-4 right-4 z-50 max-w-md w-[calc(100vw-2rem)] shadow-lg border px-3.5 py-3 flex flex-col gap-2.5 ${
        isDark
          ? 'bg-zinc-900 text-zinc-100 border-red-700/80'
          : 'bg-white text-zinc-900 border-red-300'
      }`}
    >
      <div className="flex items-start justify-between gap-2.5">
        <div className="flex items-start gap-2 min-w-0">
          <div
            className={`mt-0.5 p-1 border shrink-0 ${
              isDark
                ? 'bg-red-950/60 border-red-800 text-red-300'
                : 'bg-red-50 border-red-200 text-red-700'
            }`}
          >
            <Printer className="w-3.5 h-3.5" />
          </div>
          <div className="min-w-0 space-y-0.5">
            <p
              className={`text-xs font-bold leading-tight ${
                isDark ? 'text-red-300' : 'text-red-700'
              }`}
            >
              Error de impresora · {count} pendiente{count > 1 ? 's' : ''}
            </p>
            <p
              className={`text-[11px] leading-snug line-clamp-2 break-words ${
                isDark ? 'text-zinc-300' : 'text-zinc-600'
              }`}
              title={firstError}
            >
              {firstError}
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={onHide}
          aria-label="Ocultar alerta de impresora"
          title="Ocultar alerta"
          className={`p-1 border shrink-0 cursor-pointer transition-colors ${
            isDark
              ? 'border-zinc-700 text-zinc-400 hover:text-zinc-100 hover:bg-zinc-800'
              : 'border-zinc-200 text-zinc-500 hover:text-zinc-900 hover:bg-zinc-100'
          }`}
        >
          <X className="w-3.5 h-3.5" />
        </button>
      </div>

      <div className="flex items-center justify-end gap-2">
        <button
          type="button"
          disabled={retrying}
          onClick={() => {
            void onRetryAll();
          }}
          className={`inline-flex items-center gap-1.5 px-2.5 py-1 text-[11px] font-bold border cursor-pointer disabled:opacity-50 transition-colors ${
            isDark
              ? 'bg-red-700 border-red-600 text-white hover:bg-red-600'
              : 'bg-red-600 border-red-700 text-white hover:bg-red-700'
          }`}
        >
          <RefreshCw className={`w-3 h-3 ${retrying ? 'animate-spin' : ''}`} />
          <span>Reintentar ({count})</span>
        </button>
        <button
          type="button"
          disabled={retrying}
          onClick={onDiscardAll}
          className={`inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold border cursor-pointer disabled:opacity-50 transition-colors ${
            isDark
              ? 'bg-zinc-800 border-zinc-700 text-zinc-200 hover:bg-zinc-700'
              : 'bg-zinc-50 border-zinc-300 text-zinc-700 hover:bg-zinc-100'
          }`}
        >
          <Trash2 className="w-3 h-3" />
          <span>Descartar</span>
        </button>
      </div>
    </div>
  );
}

export interface PosPrintPendingBadgeProps {
  pendingCount: number;
  toastVisible: boolean;
  onReopenToast: () => void;
}

export function PosPrintPendingBadge({
  pendingCount,
  toastVisible,
  onReopenToast,
}: PosPrintPendingBadgeProps) {
  if (pendingCount <= 0 || toastVisible) return null;

  return (
    <button
      type="button"
      onClick={onReopenToast}
      title={`${pendingCount} impresión(es) pendiente(s). Clic para revisar.`}
      aria-label={`Ver ${pendingCount} impresión(es) pendiente(s)`}
      className="h-8 px-2 inline-flex items-center gap-1 border border-amber-400 bg-amber-50 hover:bg-amber-100 text-amber-800 text-[11px] font-mono font-bold cursor-pointer shrink-0 transition-colors"
    >
      <Printer className="w-3.5 h-3.5 shrink-0" />
      <span>{pendingCount}</span>
    </button>
  );
}

export default PosPrintErrorToast;

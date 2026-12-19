'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AlertTriangle, Check, Send, X } from 'lucide-react';
import ElianaModalScope from '@/components/ui/ElianaModalScope';
import {
  deserializeGroupInstanceFromItem,
  extractManualNoteFromComanda,
  type PendingGroupInstanceSummary,
} from '@/lib/posGroupComposerEngine';
import type { PosOrdenItem } from '@/components/pos/types';

export interface ConfirmSendComandaParams {
  promoteIncomplete: boolean;
  notaGeneral: string;
  idempotencyKey: string;
}

export interface ConfirmSendItemDisplay {
  chips: Array<{ grupo: string; opcion: string }>;
  manualNote: string;
}

/**
 * Genera una clave de idempotencia estable para el envío de comanda.
 */
export function buildComandaIdempotencyKey(ordenId: string, timestampMs = Date.now()): string {
  const safeOrderId = String(ordenId || 'orden').trim() || 'orden';
  return `cmd-${safeOrderId}-${timestampMs}`;
}

/**
 * Extrae chips limpios desde `componentes_compuesto` y la nota manual libre
 * sin repetir tags `[Grupo: Opción]`.
 */
export function getConfirmSendItemDisplay(item: PosOrdenItem): ConfirmSendItemDisplay {
  const parsed = deserializeGroupInstanceFromItem(item);
  const chips: Array<{ grupo: string; opcion: string }> = parsed
    ? [...parsed.selections]
        .sort((a, b) => (a.grupo_orden ?? 0) - (b.grupo_orden ?? 0))
        .map((sel) => ({
          grupo: sel.grupo_nombre,
          opcion: sel.opcion_nombre,
        }))
    : (Array.isArray(item.componentes_compuesto) ? item.componentes_compuesto : [])
        .filter(
          (c) =>
            c &&
            c.grupo !== '__GROUP_META__' &&
            c.grupo !== 'ORIGEN' &&
            c.grupo !== 'MENU_GRUPO' &&
            c.grupo !== 'MENU_ROL' &&
            Boolean(c.opcion)
        )
        .map((c) => ({
          grupo: c.grupo,
          opcion: c.opcion,
        }));

  const manualNote = extractManualNoteFromComanda(item.notas_comanda);
  return { chips, manualNote };
}

/**
 * Guardia pura anti-doble-envío para confirmar comanda una sola vez por clave.
 */
export function shouldAcceptComandaConfirm(state: {
  isSubmitting: boolean;
  idempotencyKey: string;
  lastSubmittedKey: string | null;
  pendingCount: number;
}): boolean {
  if (state.isSubmitting) return false;
  if (state.pendingCount <= 0) return false;
  if (!state.idempotencyKey) return false;
  if (state.lastSubmittedKey === state.idempotencyKey) return false;
  return true;
}

export interface PosConfirmSendComandaModalProps {
  isOpen: boolean;
  ordenId: string;
  ordenLabel: string;
  pendingKitchenItems: PosOrdenItem[];
  incompleteGroups: PendingGroupInstanceSummary[];
  initialNotaGeneral?: string;
  themeMode?: 'LIGHT' | 'DARK';
  isSubmitting: boolean;
  onCompleteIncompleteGroup?: (instance: PendingGroupInstanceSummary) => void;
  onConfirmSend: (params: ConfirmSendComandaParams) => void;
  onClose: () => void;
}

export default function PosConfirmSendComandaModal({
  isOpen,
  ordenId,
  ordenLabel,
  pendingKitchenItems,
  incompleteGroups,
  initialNotaGeneral = '',
  themeMode = 'LIGHT',
  isSubmitting,
  onCompleteIncompleteGroup,
  onConfirmSend,
  onClose,
}: PosConfirmSendComandaModalProps) {
  const [notaGeneral, setNotaGeneral] = useState(initialNotaGeneral);
  const [idempotencyKey, setIdempotencyKey] = useState('');
  const lastSubmittedKeyRef = useRef<string | null>(null);
  const wasOpenRef = useRef(false);
  const confirmBtnRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    if (isOpen && !wasOpenRef.current) {
      wasOpenRef.current = true;
      setNotaGeneral(initialNotaGeneral || '');
      const freshKey = buildComandaIdempotencyKey(ordenId, Date.now());
      setIdempotencyKey(freshKey);
      lastSubmittedKeyRef.current = null;
      const timer = setTimeout(() => {
        confirmBtnRef.current?.focus();
      }, 20);
      return () => clearTimeout(timer);
    } else if (!isOpen && wasOpenRef.current) {
      wasOpenRef.current = false;
      lastSubmittedKeyRef.current = null;
    }
  }, [isOpen, ordenId, initialNotaGeneral]);

  const hasIncomplete = incompleteGroups.length > 0;
  const totalUnits = pendingKitchenItems.reduce((acc, it) => acc + Math.max(0, Number(it.cantidad) || 0), 0);

  const handleConfirm = useCallback(() => {
    if (
      !shouldAcceptComandaConfirm({
        isSubmitting,
        idempotencyKey,
        lastSubmittedKey: lastSubmittedKeyRef.current,
        pendingCount: pendingKitchenItems.length,
      })
    ) {
      return;
    }
    lastSubmittedKeyRef.current = idempotencyKey;
    onConfirmSend({
      promoteIncomplete: hasIncomplete,
      notaGeneral: notaGeneral.trim(),
      idempotencyKey,
    });
  }, [hasIncomplete, idempotencyKey, isSubmitting, notaGeneral, onConfirmSend, pendingKitchenItems.length]);

  const handleSafeClose = useCallback(() => {
    if (isSubmitting) return;
    onClose();
  }, [isSubmitting, onClose]);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Enter' && !e.shiftKey && !e.ctrlKey && !e.altKey && !e.metaKey) {
        const target = e.target as HTMLElement | null;
        if (target?.tagName === 'TEXTAREA') return;
        const isCancelOrCompleteBtn =
          target?.tagName === 'BUTTON' && target.getAttribute('data-comanda-confirm') !== 'true';
        if (isCancelOrCompleteBtn) return;
        e.preventDefault();
        e.stopImmediatePropagation();
        if (e.repeat) return;
        handleConfirm();
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [handleConfirm, isOpen]);

  const isDark = themeMode === 'DARK';
  const cardCls = isDark
    ? 'bg-zinc-900 text-zinc-100 border-zinc-700'
    : 'bg-white text-zinc-950 border-zinc-300';
  const mutedCls = isDark ? 'text-zinc-400' : 'text-zinc-500';
  const rowCls = isDark
    ? 'bg-zinc-800/70 border-zinc-700/80'
    : 'bg-zinc-50 border-zinc-200';
  const chipCls = isDark
    ? 'bg-zinc-700/90 text-zinc-200 border-zinc-600'
    : 'bg-zinc-100 text-zinc-700 border-zinc-200';
  const inputCls = isDark
    ? 'bg-zinc-950 text-zinc-100 border-zinc-700 placeholder:text-zinc-500'
    : 'bg-white text-zinc-950 border-zinc-300 placeholder:text-zinc-400';

  return (
    <ElianaModalScope
      open={isOpen}
      onClose={handleSafeClose}
      priority={50}
      autoFocusOnOpen={false}
      trapArrows={false}
      className="fixed inset-0 z-[9997] bg-zinc-950/60 backdrop-blur-[1px] flex items-end sm:items-center justify-center p-0 sm:p-4"
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="confirm-send-comanda-title"
        onClick={(e) => e.stopPropagation()}
        className={`w-full sm:max-w-lg rounded-t-2xl sm:rounded-2xl border shadow-2xl flex flex-col max-h-[88vh] overflow-hidden ${cardCls}`}
      >
        <div
          className={`flex items-center justify-between px-4 py-3 border-b shrink-0 ${
            isDark ? 'border-zinc-800' : 'border-zinc-200'
          }`}
        >
          <div className="min-w-0">
            <h3 id="confirm-send-comanda-title" className="text-sm sm:text-base font-black truncate">
              Confirmar envío a cocina
            </h3>
            <p className={`text-xs truncate ${mutedCls}`}>
              {ordenLabel} · {pendingKitchenItems.length} línea(s) · {totalUnits} unidad(es)
            </p>
          </div>
          <button
            type="button"
            onClick={handleSafeClose}
            disabled={isSubmitting}
            aria-label="Cerrar"
            className={`p-1.5 rounded-lg border cursor-pointer disabled:opacity-40 ${
              isDark
                ? 'border-zinc-700 hover:bg-zinc-800 text-zinc-300'
                : 'border-zinc-200 hover:bg-zinc-100 text-zinc-600'
            }`}
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex-1 min-h-0 overflow-y-auto px-4 py-3 space-y-3">
          {hasIncomplete && (
            <div className="rounded-xl border border-amber-300 bg-amber-50 text-amber-950 p-3 space-y-2">
              <div className="flex items-start gap-2">
                <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                <div className="text-xs leading-relaxed">
                  <strong>
                    Hay {incompleteGroups.length} menú(s) o grupo(s) en construcción sin completar.
                  </strong>{' '}
                  Puedes completarlos ahora antes de enviar o confirmar y enviarlos así.
                </div>
              </div>
              {onCompleteIncompleteGroup && (
                <div className="flex justify-end">
                  <button
                    type="button"
                    disabled={isSubmitting}
                    onClick={() => {
                      const first = incompleteGroups[0];
                      if (first) onCompleteIncompleteGroup(first);
                    }}
                    className="px-3 py-1.5 rounded-lg bg-amber-500 hover:bg-amber-600 text-white text-xs font-bold cursor-pointer disabled:opacity-50"
                  >
                    Completar ahora
                  </button>
                </div>
              )}
            </div>
          )}

          <div className="space-y-2">
            {pendingKitchenItems.map((it) => {
              const { chips, manualNote } = getConfirmSendItemDisplay(it);
              return (
                <div
                  key={it.id}
                  className={`rounded-xl border px-3 py-2.5 space-y-1.5 ${rowCls}`}
                >
                  <div className="flex items-baseline justify-between gap-2">
                    <div className="text-xs sm:text-sm font-bold leading-snug">
                      <span className="inline-block min-w-[2ch] tabular-nums font-black text-blue-600">
                        {it.cantidad}×
                      </span>{' '}
                      {it.nombre_producto}
                    </div>
                  </div>
                  {chips.length > 0 && (
                    <div className="flex flex-wrap gap-1">
                      {chips.map((chip, idx) => (
                        <span
                          key={`${it.id}-chip-${idx}`}
                          className={`inline-flex items-center px-2 py-0.5 rounded-md border text-[10px] font-semibold ${chipCls}`}
                        >
                          {chip.grupo}: {chip.opcion}
                        </span>
                      ))}
                    </div>
                  )}
                  {manualNote && (
                    <div
                      className={`text-[11px] font-medium italic ${
                        isDark ? 'text-amber-300' : 'text-amber-800'
                      }`}
                    >
                      Nota: {manualNote}
                    </div>
                  )}
                </div>
              );
            })}
          </div>

          <div className="space-y-1 pt-1">
            <label
              htmlFor="comanda-nota-general"
              className={`block text-[11px] font-bold uppercase tracking-wide ${mutedCls}`}
            >
              Nota general para cocina (opcional)
            </label>
            <input
              id="comanda-nota-general"
              type="text"
              value={notaGeneral}
              onChange={(e) => setNotaGeneral(e.target.value)}
              disabled={isSubmitting}
              placeholder="Ej: Todo junto, prioridad, traer cubiertos..."
              className={`w-full h-9 px-3 rounded-lg border text-xs outline-none focus:ring-2 focus:ring-blue-500 ${inputCls}`}
            />
          </div>
        </div>

        <div
          className={`flex items-center justify-end gap-2 px-4 py-3 border-t shrink-0 ${
            isDark ? 'border-zinc-800 bg-zinc-900' : 'border-zinc-200 bg-zinc-50'
          }`}
        >
          <button
            type="button"
            onClick={handleSafeClose}
            disabled={isSubmitting}
            className={`h-10 px-4 rounded-lg border text-xs font-bold cursor-pointer disabled:opacity-50 ${
              isDark
                ? 'border-zinc-700 bg-zinc-800 hover:bg-zinc-700 text-zinc-200'
                : 'border-zinc-300 bg-white hover:bg-zinc-100 text-zinc-800'
            }`}
          >
            Cancelar
          </button>
          <button
            ref={confirmBtnRef}
            type="button"
            data-comanda-confirm="true"
            disabled={isSubmitting || pendingKitchenItems.length === 0}
            onClick={handleConfirm}
            className="h-10 px-4 rounded-lg bg-[#1D4ED8] hover:bg-blue-700 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
          >
            {isSubmitting ? (
              <>
                <Check className="w-3.5 h-3.5" />
                Enviando...
              </>
            ) : (
              <>
                <Send className="w-3.5 h-3.5" />
                {hasIncomplete ? 'Confirmar y enviar así' : 'Confirmar y enviar'}
              </>
            )}
          </button>
        </div>
      </div>
    </ElianaModalScope>
  );
}

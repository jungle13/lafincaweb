'use client';

import React, { useEffect, useState } from 'react';
import { Bike, CreditCard, X, AlertCircle } from 'lucide-react';
import type { PosOrden } from './types';

function formatMoney(n: number): string {
  return '$' + Math.round(Number(n || 0)).toLocaleString('es-CO');
}

export interface PosDomicilioChargeModeModalProps {
  isOpen: boolean;
  orden: PosOrden | null;
  busy?: boolean;
  onSelectPagoInmediato: () => void;
  onSelectContraentrega: () => void;
  onClose: () => void;
}

export function PosDomicilioChargeModeModal({
  isOpen,
  orden,
  busy = false,
  onSelectPagoInmediato,
  onSelectContraentrega,
  onClose,
}: PosDomicilioChargeModeModalProps) {
  const [selectedMode, setSelectedMode] = useState<'INMEDIATO' | 'CONTRAENTREGA'>('INMEDIATO');

  useEffect(() => {
    if (isOpen) {
      setSelectedMode('INMEDIATO');
    }
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      // Bloquear atajos subyacentes de PosAppShell mientras el modal esté abierto
      e.stopPropagation();
      if (e.key === 'Escape') {
        e.preventDefault();
        if (!busy) onClose();
        return;
      }
      if (busy) return;
      if (e.key === '1') {
        e.preventDefault();
        setSelectedMode('INMEDIATO');
        onSelectPagoInmediato();
        return;
      }
      if (e.key === '2') {
        e.preventDefault();
        setSelectedMode('CONTRAENTREGA');
        onSelectContraentrega();
        return;
      }
      if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') {
        e.preventDefault();
        setSelectedMode('INMEDIATO');
        return;
      }
      if (e.key === 'ArrowRight' || e.key === 'ArrowDown') {
        e.preventDefault();
        setSelectedMode('CONTRAENTREGA');
        return;
      }
      if (e.key === 'Enter') {
        e.preventDefault();
        if (selectedMode === 'INMEDIATO') {
          onSelectPagoInmediato();
        } else {
          onSelectContraentrega();
        }
      }
    };
    window.addEventListener('keydown', handleKeyDown, true);
    return () => window.removeEventListener('keydown', handleKeyDown, true);
  }, [isOpen, busy, selectedMode, onClose, onSelectPagoInmediato, onSelectContraentrega]);

  if (!isOpen || !orden) return null;

  const missingData =
    !String(orden.cliente_nombre || '').trim() ||
    !String(orden.cliente_telefono || '').trim() ||
    !String(orden.cliente_direccion || '').trim();

  return (
    <div
      className="fixed inset-0 z-[10050] bg-zinc-950/60 backdrop-blur-xs flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Modalidad de cobro de domicilio"
      onClick={() => {
        if (!busy) onClose();
      }}
    >
      <div
        className="bg-white rounded-2xl border border-zinc-300 shadow-2xl max-w-xl w-full p-5 space-y-4"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3 border-b border-zinc-200 pb-3">
          <div>
            <h3 className="text-base font-bold text-zinc-950">
              ¿Cómo se cobra este domicilio?
            </h3>
            <p className="text-xs text-zinc-600 mt-0.5 tabular-nums">
              {orden.consecutivo} · {orden.cliente_nombre || 'Sin cliente'} · Total{' '}
              <b className="text-zinc-950">{formatMoney(orden.gran_total)}</b>
            </p>
          </div>
          <button
            type="button"
            disabled={busy}
            onClick={onClose}
            className="p-1.5 rounded-lg text-zinc-500 hover:bg-zinc-100 hover:text-zinc-900 cursor-pointer disabled:opacity-40"
            aria-label="Cerrar"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <button
            type="button"
            disabled={busy}
            onClick={() => {
              setSelectedMode('INMEDIATO');
              onSelectPagoInmediato();
            }}
            onMouseEnter={() => setSelectedMode('INMEDIATO')}
            className={`text-left p-4 rounded-xl border-2 transition cursor-pointer disabled:opacity-50 ${
              selectedMode === 'INMEDIATO'
                ? 'border-emerald-600 bg-emerald-50 shadow-sm ring-2 ring-emerald-500/30'
                : 'border-zinc-200 bg-zinc-50 hover:border-emerald-400'
            }`}
          >
            <div className="flex items-center justify-between gap-2 mb-2">
              <span className="inline-flex items-center justify-center w-8 h-8 rounded-lg bg-emerald-600 text-white">
                <CreditCard className="w-4 h-4" />
              </span>
              <span className="px-2 py-0.5 rounded bg-zinc-900 text-white text-[10px] font-mono font-bold">
                1
              </span>
            </div>
            <div className="font-bold text-sm text-zinc-950">
              Pago inmediato
            </div>
            <div className="text-[11px] font-semibold text-emerald-800 mt-0.5">
              Ya pagó / Transferencia / Efectivo ahora
            </div>
            <p className="text-[11px] text-zinc-600 mt-2 leading-snug">
              Abre el modal de cobro, emite factura y abre el cajón <b>solo si recibe efectivo</b>.
            </p>
          </button>

          <button
            type="button"
            disabled={busy}
            onClick={() => {
              setSelectedMode('CONTRAENTREGA');
              onSelectContraentrega();
            }}
            onMouseEnter={() => setSelectedMode('CONTRAENTREGA')}
            className={`text-left p-4 rounded-xl border-2 transition cursor-pointer disabled:opacity-50 ${
              selectedMode === 'CONTRAENTREGA'
                ? 'border-amber-600 bg-amber-50 shadow-sm ring-2 ring-amber-500/30'
                : 'border-zinc-200 bg-zinc-50 hover:border-amber-400'
            }`}
          >
            <div className="flex items-center justify-between gap-2 mb-2">
              <span className="inline-flex items-center justify-center w-8 h-8 rounded-lg bg-amber-600 text-white">
                <Bike className="w-4 h-4" />
              </span>
              <span className="px-2 py-0.5 rounded bg-zinc-900 text-white text-[10px] font-mono font-bold">
                2
              </span>
            </div>
            <div className="font-bold text-sm text-zinc-950">
              Cobro al regresar domiciliario
            </div>
            <div className="text-[11px] font-semibold text-amber-800 mt-0.5">
              Contraentrega (Pendiente en caja)
            </div>
            <p className="text-[11px] text-zinc-600 mt-2 leading-snug">
              Imprime comprobante para el cliente, <b>no registra pago</b> y <b>no abre el cajón</b>.
            </p>
            {missingData && (
              <div className="mt-2 inline-flex items-center gap-1 text-[10px] font-bold text-red-700 bg-red-50 border border-red-200 rounded px-2 py-0.5">
                <AlertCircle className="w-3 h-3 shrink-0" />
                Pedirá datos de envío antes de despachar
              </div>
            )}
          </button>
        </div>

        <div className="flex items-center justify-between text-[11px] text-zinc-500 pt-1 border-t border-zinc-100">
          <span>
            Atajos: <kbd className="px-1.5 py-0.5 bg-zinc-100 border border-zinc-300 rounded font-mono">1</kbd> /{' '}
            <kbd className="px-1.5 py-0.5 bg-zinc-100 border border-zinc-300 rounded font-mono">2</kbd> o{' '}
            <kbd className="px-1.5 py-0.5 bg-zinc-100 border border-zinc-300 rounded font-mono">←</kbd>{' '}
            <kbd className="px-1.5 py-0.5 bg-zinc-100 border border-zinc-300 rounded font-mono">→</kbd> +{' '}
            <kbd className="px-1.5 py-0.5 bg-zinc-100 border border-zinc-300 rounded font-mono">Enter</kbd>
          </span>
          <button
            type="button"
            disabled={busy}
            onClick={onClose}
            className="text-zinc-600 hover:text-zinc-900 font-semibold cursor-pointer"
          >
            Cancelar (Esc)
          </button>
        </div>
      </div>
    </div>
  );
}

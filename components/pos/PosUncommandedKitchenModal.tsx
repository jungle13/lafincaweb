'use client';

import React, { useEffect, useRef, useState } from 'react';
import { ChefHat, X } from 'lucide-react';
import type { PosOrdenItem } from './types';

interface PosUncommandedKitchenModalProps {
  isOpen: boolean;
  busy?: boolean;
  pendingItems: PosOrdenItem[];
  onClose: () => void;
  onConfirmAndSend: (notaCocina: string) => Promise<void> | void;
}

const NOTAS_RAPIDAS_COCINA = [
  'Preparar de inmediato',
  'Cliente recoge en 15 min',
  'Para llevar ya',
];

export default function PosUncommandedKitchenModal({
  isOpen,
  busy = false,
  pendingItems,
  onClose,
  onConfirmAndSend,
}: PosUncommandedKitchenModalProps) {
  const [nota, setNota] = useState('');
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!isOpen) return;
    setNota('');
    const t = setTimeout(() => {
      inputRef.current?.focus();
    }, 50);
    return () => clearTimeout(t);
  }, [isOpen]);

  if (!isOpen) return null;

  const handleSubmit = async (e?: React.FormEvent) => {
    e?.preventDefault();
    await onConfirmAndSend(nota.trim());
  };

  return (
    <div
      data-pos-modal="true"
      className="fixed inset-0 z-[10012] bg-zinc-950/55 flex items-center justify-center p-4"
      onKeyDown={(e) => {
        if (e.key === 'Escape') {
          e.preventDefault();
          onClose();
        }
      }}
    >
      <form
        onSubmit={(e) => void handleSubmit(e)}
        className="bg-white rounded-xl border border-zinc-300 shadow-2xl max-w-md w-full p-5 space-y-4"
      >
        <div className="flex items-start justify-between gap-2">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-lg bg-amber-100 border border-amber-300 flex items-center justify-center shrink-0">
              <ChefHat className="w-4 h-4 text-amber-800" />
            </div>
            <div>
              <h3 className="font-bold text-base text-zinc-900">
                Enviar Comanda antes de Cobrar
              </h3>
              <p className="text-[11px] text-zinc-500">
                Hay {pendingItems.length} producto(s) sin enviar a cocina.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1 text-zinc-500 hover:text-zinc-800 cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="max-h-28 overflow-y-auto bg-zinc-50 border border-zinc-200 rounded-lg p-2.5 space-y-1 text-xs">
          {pendingItems.map((it) => (
            <div key={it.id} className="flex items-center justify-between text-zinc-800">
              <span className="font-semibold truncate">
                {it.cantidad}x {it.nombre_producto}
              </span>
              <span className="text-[10px] font-mono text-amber-700 bg-amber-50 border border-amber-200 px-1.5 py-0.5 rounded">
                PENDIENTE
              </span>
            </div>
          ))}
        </div>

        <div>
          <label className="text-xs font-bold text-zinc-800 block mb-1">
            Nota u hora de preparación para cocina (opcional)
          </label>
          <input
            ref={inputRef}
            type="text"
            value={nota}
            onChange={(e) => setNota(e.target.value)}
            placeholder='Ej: "Preparar a la 1:30 PM", "Para llevar ya"...'
            className="w-full px-3 py-2.5 border border-zinc-300 focus:border-zinc-900 rounded-lg text-sm font-medium text-zinc-900 outline-none"
          />
        </div>

        <div className="flex flex-wrap gap-1.5">
          {NOTAS_RAPIDAS_COCINA.map((n) => (
            <button
              key={n}
              type="button"
              onClick={() => {
                setNota(n);
                inputRef.current?.focus();
              }}
              className="px-2.5 py-1 rounded-md bg-zinc-100 hover:bg-zinc-200 border border-zinc-200 text-[11px] font-medium text-zinc-700 cursor-pointer"
            >
              {n}
            </button>
          ))}
        </div>

        <div className="flex items-center justify-end gap-2 pt-2 border-t border-zinc-200">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 rounded-lg bg-white hover:bg-zinc-100 border border-zinc-300 text-xs font-semibold text-zinc-700 cursor-pointer"
          >
            Cancelar (ESC)
          </button>
          <button
            type="submit"
            disabled={busy}
            className="px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer"
          >
            <ChefHat className="w-3.5 h-3.5" />
            <span>{busy ? 'Enviando y Cobrando...' : 'Enviar Comanda y Cobrar (ENTER)'}</span>
          </button>
        </div>
      </form>
    </div>
  );
}

'use client';

import React, { useEffect, useRef, useState } from 'react';
import { Unlock, X } from 'lucide-react';
import type { PosDispositivo } from './types';

interface PosManualDrawerModalProps {
  isOpen: boolean;
  busy?: boolean;
  cajaNombre: string;
  cajeroNombre: string;
  drawers?: PosDispositivo[];
  onClose: () => void;
  onConfirm: (motivo: string, targetDispositivoId?: string) => Promise<void> | void;
}

const MOTIVOS_RAPIDOS = [
  'Cambio / sencillo de billetes',
  'Verificación administrativa de efectivo',
  'Organización de billetes y monedas',
  'Revisión de soporte o factura',
];

export default function PosManualDrawerModal({
  isOpen,
  busy = false,
  cajaNombre,
  cajeroNombre,
  drawers = [],
  onClose,
  onConfirm,
}: PosManualDrawerModalProps) {
  const [motivo, setMotivo] = useState('');
  const [error, setError] = useState('');
  const [selectedDrawerId, setSelectedDrawerId] = useState<string>('');
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!isOpen) return;
    setMotivo('');
    setError('');
    setSelectedDrawerId(drawers[0]?.id || '');
    const t = setTimeout(() => {
      inputRef.current?.focus();
    }, 50);
    return () => clearTimeout(t);
  }, [isOpen, drawers]);

  if (!isOpen) return null;

  const handleSubmit = async (e?: React.FormEvent) => {
    e?.preventDefault();
    const clean = motivo.trim();
    if (!clean) {
      setError('Ingresa brevemente el motivo por el cual abres el cajón.');
      inputRef.current?.focus();
      return;
    }
    setError('');
    await onConfirm(clean, selectedDrawerId || undefined);
  };

  return (
    <div
      data-pos-modal="true"
      className="fixed inset-0 z-[10010] bg-zinc-900/40 flex items-center justify-center p-4"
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
              <Unlock className="w-4 h-4 text-amber-800" />
            </div>
            <div>
              <h3 className="font-bold text-base text-zinc-900">Apertura Manual de Cajón</h3>
              <p className="text-[11px] text-zinc-500">
                {cajaNombre} · Operario: <b className="text-zinc-800">{cajeroNombre}</b>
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

        <p className="text-xs text-zinc-600 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2">
          Se imprimirá una tirilla de auditoría con consecutivo único y se guardará el respaldo en PDF.
        </p>

        {drawers.length > 1 && (
          <div>
            <label className="text-xs font-medium text-zinc-800 block mb-1">
              Cajón Monedero a abrir
            </label>
            <select
              value={selectedDrawerId}
              onChange={(e) => setSelectedDrawerId(e.target.value)}
              className="w-full px-3 py-2 border border-zinc-300 bg-white text-xs font-medium text-zinc-900 outline-none"
            >
              {drawers.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.nombre_monedero || `Monedero en ${d.nombre}`} ({d.conexion === 'USB_WINDOWS' ? 'USB' : d.direccion})
                </option>
              ))}
            </select>
          </div>
        )}

        <div>
          <label className="text-xs font-bold text-zinc-800 block mb-1">
            Motivo / Observación de apertura *
          </label>
          <input
            ref={inputRef}
            type="text"
            value={motivo}
            onChange={(e) => {
              setMotivo(e.target.value);
              if (error) setError('');
            }}
            placeholder="Ej: Cambio de sencillo para cliente..."
            className="w-full px-3 py-2.5 border border-zinc-300 focus:border-zinc-900 rounded-lg text-sm font-medium text-zinc-900 outline-none"
          />
          {error && <p className="text-xs font-semibold text-red-600 mt-1">{error}</p>}
        </div>

        <div className="flex flex-wrap gap-1.5">
          {MOTIVOS_RAPIDOS.map((m) => (
            <button
              key={m}
              type="button"
              onClick={() => {
                setMotivo(m);
                setError('');
                inputRef.current?.focus();
              }}
              className="px-2.5 py-1 rounded-md bg-zinc-100 hover:bg-zinc-200 border border-zinc-200 text-[11px] font-medium text-zinc-700 cursor-pointer"
            >
              {m}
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
            className="px-4 py-2 rounded-lg bg-amber-500 hover:bg-amber-400 disabled:opacity-50 border border-amber-600 text-xs font-bold text-zinc-950 flex items-center gap-1.5 cursor-pointer"
          >
            <Unlock className="w-3.5 h-3.5" />
            <span>{busy ? 'Abriendo...' : 'Abrir Cajón e Imprimir (ENTER)'}</span>
          </button>
        </div>
      </form>
    </div>
  );
}

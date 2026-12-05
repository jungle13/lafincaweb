'use client';

import React, { useState } from 'react';
import { AlertTriangle, CheckCircle2, Lock, Printer, ShieldAlert, X } from 'lucide-react';
import ElianaModalScope from '@/components/ui/ElianaModalScope';
import type { PosOrdenItem } from './types';

interface PosCancelCommandedItemModalProps {
  item: PosOrdenItem;
  busyAction: boolean;
  errorMsg?: string | null;
  onConfirmCancel: (params: { motivo: string; supervisorPin: string; reenviarComanda: boolean }) => Promise<void>;
  onClose: () => void;
}

const MOTIVOS_RAPIDOS = [
  'Error de digitación al comandar',
  'Cliente cambió de plato',
  'Producto agotado en cocina',
  'Demora en preparación',
];

export default function PosCancelCommandedItemModal({
  item,
  busyAction,
  errorMsg,
  onConfirmCancel,
  onClose,
}: PosCancelCommandedItemModalProps) {
  const [motivo, setMotivo] = useState('');
  const [supervisorPin, setSupervisorPin] = useState('');
  const [reenviarComanda, setReenviarComanda] = useState(true);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!motivo.trim() || !supervisorPin.trim() || busyAction) return;
    await onConfirmCancel({
      motivo: motivo.trim(),
      supervisorPin: supervisorPin.trim(),
      reenviarComanda,
    });
  };

  return (
    <ElianaModalScope
      open
      priority={55}
      onClose={onClose}
      className="fixed inset-0 z-[10060] bg-zinc-950/60 backdrop-blur-[1px] flex items-center justify-center p-4"
    >
      <form
        onSubmit={(e) => void handleSubmit(e)}
        className="bg-white border border-zinc-300 max-w-md w-full p-5 space-y-4 shadow-2xl"
      >
        <div className="flex items-start justify-between gap-2 border-b border-zinc-200 pb-3">
          <div className="flex items-center gap-2 text-rose-700">
            <ShieldAlert className="w-5 h-5 shrink-0" />
            <div>
              <h3 className="font-extrabold text-sm text-zinc-950">
                Anular Producto Ya Comandado
              </h3>
              <p className="text-[11px] text-zinc-500">
                {item.cantidad}x {item.nombre_producto}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1 text-zinc-400 hover:text-zinc-800 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-2.5 bg-amber-50 border border-amber-200 text-[11px] text-amber-950 flex items-start gap-2">
          <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
          <span>
            Este producto ya fue enviado a cocina. Se actualizará el Kanban de cocina y quedará registrado en la precuenta en <b>$0 (COMANDADO - DEVUELTO)</b>.
          </span>
        </div>

        {errorMsg && (
          <div className="p-2.5 bg-rose-50 border border-rose-200 text-xs font-semibold text-rose-800">
            {errorMsg}
          </div>
        )}

        <div className="space-y-1.5">
          <label className="block font-mono text-[10px] font-bold uppercase tracking-wider text-zinc-600">
            1. Motivo de cancelación / devolución
          </label>
          <div className="flex flex-wrap gap-1.5">
            {MOTIVOS_RAPIDOS.map((m) => (
              <button
                key={m}
                type="button"
                onClick={() => setMotivo(m)}
                className={`px-2 py-1 border text-[11px] font-semibold cursor-pointer ${
                  motivo === m
                    ? 'bg-[#111111] text-white border-[#111111]'
                    : 'bg-zinc-50 text-zinc-700 border-zinc-200 hover:bg-zinc-100'
                }`}
              >
                {m}
              </button>
            ))}
          </div>
          <input
            type="text"
            autoFocus
            required
            value={motivo}
            onChange={(e) => setMotivo(e.target.value)}
            placeholder="Escribe o selecciona el motivo..."
            className="w-full px-3 py-2 border border-zinc-300 text-xs font-semibold outline-none focus:border-[#111111]"
          />
        </div>

        <div className="space-y-1.5">
          <label className="block font-mono text-[10px] font-bold uppercase tracking-wider text-zinc-600">
            2. Contraseña / PIN Administrativo (Autorización)
          </label>
          <div className="relative">
            <Lock className="w-4 h-4 text-zinc-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="password"
              required
              value={supervisorPin}
              onChange={(e) => setSupervisorPin(e.target.value)}
              placeholder="Contraseña de usuario Administrativo"
              className="w-full pl-9 pr-3 py-2 border border-zinc-300 text-xs font-bold outline-none focus:border-[#111111]"
            />
          </div>
        </div>

        <label className="flex items-center gap-2 p-2.5 bg-zinc-50 border border-zinc-200 cursor-pointer text-xs font-semibold text-zinc-800">
          <input
            type="checkbox"
            checked={reenviarComanda}
            onChange={(e) => setReenviarComanda(e.target.checked)}
          />
          <Printer className="w-3.5 h-3.5 text-zinc-600 shrink-0" />
          <span>Enviar aviso de cancelación / comanda actualizada a cocina</span>
        </label>

        <div className="flex justify-end gap-2 pt-2 border-t border-zinc-200">
          <button
            type="button"
            onClick={onClose}
            className="px-3.5 py-2 border border-zinc-300 bg-white hover:bg-zinc-50 text-xs font-semibold text-zinc-700 cursor-pointer"
          >
            Cancelar
          </button>
          <button
            type="submit"
            disabled={busyAction || !motivo.trim() || !supervisorPin.trim()}
            className="px-4 py-2 bg-rose-600 hover:bg-rose-700 disabled:opacity-50 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer"
          >
            <CheckCircle2 className="w-3.5 h-3.5" />
            <span>{busyAction ? 'Autorizando...' : 'Autorizar y Anular'}</span>
          </button>
        </div>
      </form>
    </ElianaModalScope>
  );
}

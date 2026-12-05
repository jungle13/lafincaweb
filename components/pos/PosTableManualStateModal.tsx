'use client';

import React, { useEffect, useState } from 'react';
import { CalendarClock, CheckCircle2, Lock, Plus, ShieldAlert, Unlock, X } from 'lucide-react';
import ElianaModalScope from '@/components/ui/ElianaModalScope';
import type { EstadoManualMesa, PosMesa } from './types';

interface PosTableManualStateModalProps {
  mesa: PosMesa;
  busy: boolean;
  onClose: () => void;
  onSubmitState: (payload: {
    mesa: PosMesa;
    estadoManual: EstadoManualMesa | null;
    motivo: string;
  }) => Promise<void>;
  onOpenNewOrderOnMesa?: (mesa: PosMesa) => void;
}

const PRESET_OPTIONS: Array<{
  estado: EstadoManualMesa;
  label: string;
  defaultMotivo: string;
  chips: string[];
  badgeCls: string;
}> = [
  {
    estado: 'OCUPADA_PAGADA',
    label: 'Ocupada (Ya pagó / Consumiendo)',
    defaultMotivo: 'Pagó por adelantado — consumiendo en mesa',
    chips: ['Pagó por adelantado — consumiendo', 'Cliente esperando acompañantes (ya pagó)', 'Consumo de mostrador sentado'],
    badgeCls: 'border-indigo-300 bg-indigo-50 text-indigo-900',
  },
  {
    estado: 'RESERVADA',
    label: 'Reservada',
    defaultMotivo: 'Reserva confirmada',
    chips: ['Reserva confirmada', 'Reserva grupo / familia', 'Reserva VIP en espera'],
    badgeCls: 'border-amber-300 bg-amber-50 text-amber-900',
  },
  {
    estado: 'FUERA_SERVICIO',
    label: 'Fuera de servicio',
    defaultMotivo: 'Mesa en limpieza / mantenimiento',
    chips: ['Mesa en limpieza / desinfección', 'Mantenimiento / mobiliario dañado', 'Zona cerrada temporalmente'],
    badgeCls: 'border-zinc-300 bg-zinc-100 text-zinc-900',
  },
];

export default function PosTableManualStateModal({
  mesa,
  busy,
  onClose,
  onSubmitState,
  onOpenNewOrderOnMesa,
}: PosTableManualStateModalProps) {
  const [selectedEstado, setSelectedEstado] = useState<EstadoManualMesa>(
    mesa.estado_manual || 'OCUPADA_PAGADA'
  );
  const [motivo, setMotivo] = useState<string>(
    mesa.motivo_estado || 'Pagó por adelantado — consumiendo en mesa'
  );

  useEffect(() => {
    setSelectedEstado(mesa.estado_manual || 'OCUPADA_PAGADA');
    setMotivo(mesa.motivo_estado || 'Pagó por adelantado — consumiendo en mesa');
  }, [mesa]);

  const activePreset = PRESET_OPTIONS.find((p) => p.estado === selectedEstado) || PRESET_OPTIONS[0];
  const hasManualState = Boolean(mesa.estado_manual);

  const handleSelectPreset = (opt: (typeof PRESET_OPTIONS)[number]) => {
    setSelectedEstado(opt.estado);
    if (!mesa.motivo_estado || PRESET_OPTIONS.some((p) => p.defaultMotivo === motivo.trim())) {
      setMotivo(opt.defaultMotivo);
    }
  };

  return (
    <ElianaModalScope
      open
      onClose={onClose}
      className="fixed inset-0 z-[10020] bg-zinc-950/60 flex items-center justify-center p-4"
    >
      <div className="bg-white border border-zinc-300 rounded-xl max-w-md w-full p-5 space-y-4 shadow-2xl">
        <div className="flex items-start justify-between gap-2 border-b border-zinc-200 pb-3">
          <div>
            <div className="font-mono text-[10px] font-bold uppercase tracking-wider text-zinc-500">
              ESTADO DE MESA SIN TICKET
            </div>
            <h3 className="text-base font-bold text-zinc-950">
              {mesa.nombre} · {mesa.zona}
            </h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="w-8 h-8 border border-zinc-300 bg-white hover:bg-zinc-100 flex items-center justify-center text-zinc-600 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {hasManualState && (
          <div className="p-3 rounded-lg border border-zinc-200 bg-zinc-50 space-y-2">
            <div className="text-xs text-zinc-700">
              Estado actual:{' '}
              <b className="text-zinc-950">
                {mesa.estado_manual === 'OCUPADA_PAGADA'
                  ? 'OCUPADA (YA PAGÓ)'
                  : mesa.estado_manual === 'RESERVADA'
                    ? 'RESERVADA'
                    : 'FUERA DE SERVICIO'}
              </b>
            </div>
            {mesa.motivo_estado && (
              <div className="text-xs text-zinc-600">
                Motivo: <b>{mesa.motivo_estado}</b>
              </div>
            )}
            <div className="flex flex-wrap gap-2 pt-1">
              <button
                type="button"
                disabled={busy}
                onClick={() =>
                  void onSubmitState({ mesa, estadoManual: null, motivo: '' })
                }
                className="flex-1 py-2 px-3 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <Unlock className="w-3.5 h-3.5" />
                Liberar / Habilitar Mesa
              </button>
              {mesa.estado_manual !== 'FUERA_SERVICIO' && onOpenNewOrderOnMesa && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => onOpenNewOrderOnMesa(mesa)}
                  className="py-2 px-3 rounded-lg border border-zinc-300 bg-white hover:bg-zinc-100 text-zinc-900 text-xs font-bold flex items-center gap-1 cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  Nuevo Pedido
                </button>
              )}
            </div>
          </div>
        )}

        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (!motivo.trim()) return;
            void onSubmitState({ mesa, estadoManual: selectedEstado, motivo: motivo.trim() });
          }}
          className="space-y-3"
        >
          <div className="space-y-1.5">
            <label className="block text-xs font-bold text-zinc-700">
              1. Selecciona el estado de la mesa
            </label>
            <div className="grid grid-cols-1 gap-1.5">
              {PRESET_OPTIONS.map((opt) => {
                const active = selectedEstado === opt.estado;
                return (
                  <button
                    key={opt.estado}
                    type="button"
                    onClick={() => handleSelectPreset(opt)}
                    className={`px-3 py-2.5 rounded-lg border text-left text-xs font-bold flex items-center justify-between cursor-pointer transition ${
                      active
                        ? 'bg-zinc-950 text-white border-zinc-950'
                        : 'bg-white text-zinc-800 border-zinc-300 hover:bg-zinc-50'
                    }`}
                  >
                    <span className="flex items-center gap-2">
                      {opt.estado === 'OCUPADA_PAGADA' ? (
                        <CheckCircle2 className="w-4 h-4 text-emerald-400" />
                      ) : opt.estado === 'RESERVADA' ? (
                        <CalendarClock className="w-4 h-4 text-amber-500" />
                      ) : (
                        <ShieldAlert className="w-4 h-4 text-rose-500" />
                      )}
                      {opt.label}
                    </span>
                    {active && <Lock className="w-3.5 h-3.5 opacity-80" />}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="space-y-1.5">
            <label className="block text-xs font-bold text-zinc-700">
              2. Motivo obligatorio
            </label>
            <input
              type="text"
              required
              value={motivo}
              onChange={(e) => setMotivo(e.target.value)}
              placeholder="Ej: Pagó en caja y sigue consumiendo / Reserva 7pm..."
              className="w-full px-3 py-2 border border-zinc-300 rounded-lg text-xs font-medium outline-none focus:border-blue-600"
            />
            <div className="flex flex-wrap gap-1 pt-0.5">
              {activePreset.chips.map((chip) => (
                <button
                  key={chip}
                  type="button"
                  onClick={() => setMotivo(chip)}
                  className={`px-2 py-1 rounded border text-[10.5px] font-semibold cursor-pointer ${activePreset.badgeCls}`}
                >
                  {chip}
                </button>
              ))}
            </div>
          </div>

          <div className="flex items-center justify-end gap-2 pt-2 border-t border-zinc-200">
            <button
              type="button"
              onClick={onClose}
              className="px-3.5 py-2 rounded-lg border border-zinc-300 text-xs font-semibold text-zinc-700 hover:bg-zinc-100 cursor-pointer"
            >
              Cancelar (Esc)
            </button>
            <button
              type="submit"
              disabled={busy || !motivo.trim()}
              className="px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white text-xs font-bold cursor-pointer"
            >
              Guardar Estado
            </button>
          </div>
        </form>
      </div>
    </ElianaModalScope>
  );
}

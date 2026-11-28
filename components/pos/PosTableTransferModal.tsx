'use client';

import React, { useEffect, useMemo, useState } from 'react';
import { ArrowRightLeft, Merge, X } from 'lucide-react';
import { formatMoney } from '@/lib/formatters';
import type { PosMesa, PosOrden } from './types';

interface PosTableTransferModalProps {
  ordenActiva: PosOrden;
  mesas: PosMesa[];
  ordenesAbiertas: PosOrden[];
  busyAction: boolean;
  onClose: () => void;
  onMoverMesa: (mesaDestino: PosMesa) => Promise<void>;
  onUnirMesas: (ordenDestino: PosOrden) => Promise<void>;
}

export default function PosTableTransferModal({
  ordenActiva,
  mesas,
  ordenesAbiertas,
  busyAction,
  onClose,
  onMoverMesa,
  onUnirMesas,
}: PosTableTransferModalProps) {
  const [tab, setTab] = useState<'MOVER' | 'UNIR'>('MOVER');
  const [selectedIdx, setSelectedIdx] = useState(0);

  const mesasLibres = useMemo(
    () =>
      mesas.filter(
        (m) =>
          m.estado === 'LIBRE' &&
          m.numero !== ordenActiva.mesa_numero &&
          !ordenesAbiertas.some((o) => o.mesa_numero === m.numero)
      ),
    [mesas, ordenActiva.mesa_numero, ordenesAbiertas]
  );

  const ordenesDestino = useMemo(
    () => ordenesAbiertas.filter((o) => o.id !== ordenActiva.id),
    [ordenesAbiertas, ordenActiva.id]
  );

  const activeListLength = tab === 'MOVER' ? mesasLibres.length : ordenesDestino.length;

  useEffect(() => {
    setSelectedIdx(0);
  }, [tab]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
        return;
      }
      if (e.key === 'Tab') {
        e.preventDefault();
        setTab((prev) => (prev === 'MOVER' ? 'UNIR' : 'MOVER'));
        return;
      }
      if (activeListLength === 0) return;
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        setSelectedIdx((i) => Math.min(activeListLength - 1, i + 1));
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        setSelectedIdx((i) => Math.max(0, i - 1));
      } else if (e.key === 'Enter' && !busyAction) {
        e.preventDefault();
        if (tab === 'MOVER' && mesasLibres[selectedIdx]) {
          void onMoverMesa(mesasLibres[selectedIdx]);
        } else if (tab === 'UNIR' && ordenesDestino[selectedIdx]) {
          void onUnirMesas(ordenesDestino[selectedIdx]);
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [activeListLength, busyAction, mesasLibres, onClose, onMoverMesa, onUnirMesas, ordenesDestino, selectedIdx, tab]);

  const origenLabel = ordenActiva.mesa_numero
    ? `Mesa ${ordenActiva.mesa_numero}`
    : ordenActiva.canal_venta === 'DOMICILIO'
      ? `Domicilio ${ordenActiva.consecutivo}`
      : `Mostrador ${ordenActiva.consecutivo}`;

  return (
    <div className="fixed inset-0 z-[9995] bg-zinc-950/50 backdrop-blur-[1px] flex items-center justify-center p-4">
      <div className="bg-white rounded-2xl border border-zinc-300 max-w-lg w-full shadow-2xl overflow-hidden flex flex-col max-h-[85vh]">
        <div className="px-5 py-3.5 border-b border-zinc-200 flex items-center justify-between bg-zinc-50">
          <div>
            <h3 className="text-sm font-black text-zinc-950">Mover o Unir Pedido</h3>
            <p className="text-[11px] text-zinc-500">
              Origen: <b className="text-zinc-800">{origenLabel}</b> · Total {formatMoney(Number(ordenActiva.gran_total || 0))}
            </p>
          </div>
          <button onClick={onClose} className="p-1.5 rounded-lg hover:bg-zinc-200 text-zinc-500 cursor-pointer">
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="grid grid-cols-2 border-b border-zinc-200 bg-zinc-100 p-1 gap-1">
          <button
            type="button"
            onClick={() => setTab('MOVER')}
            className={`py-2 rounded-lg text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer transition-colors ${
              tab === 'MOVER' ? 'bg-white text-zinc-950 shadow-sm' : 'text-zinc-600 hover:text-zinc-900'
            }`}
          >
            <ArrowRightLeft className="w-3.5 h-3.5" />
            Mover a Mesa Libre ({mesasLibres.length})
          </button>
          <button
            type="button"
            onClick={() => setTab('UNIR')}
            className={`py-2 rounded-lg text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer transition-colors ${
              tab === 'UNIR' ? 'bg-white text-zinc-950 shadow-sm' : 'text-zinc-600 hover:text-zinc-900'
            }`}
          >
            <Merge className="w-3.5 h-3.5" />
            Unir con Mesa Ocupada ({ordenesDestino.length})
          </button>
        </div>

        <div className="p-4 overflow-y-auto flex-1 space-y-2">
          {tab === 'MOVER' ? (
            mesasLibres.length === 0 ? (
              <div className="py-10 text-center text-xs text-zinc-500">
                No hay mesas libres disponibles en este momento.
              </div>
            ) : (
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                {mesasLibres.map((mesa, idx) => (
                  <button
                    key={mesa.id}
                    type="button"
                    disabled={busyAction}
                    onClick={() => void onMoverMesa(mesa)}
                    className={`p-3 rounded-xl border text-left transition-all cursor-pointer ${
                      idx === selectedIdx
                        ? 'border-blue-600 bg-blue-50 ring-2 ring-blue-600/20'
                        : 'border-zinc-200 hover:border-zinc-400 bg-white'
                    }`}
                  >
                    <div className="text-xs font-extrabold text-zinc-900">{mesa.nombre}</div>
                    <div className="text-[10px] text-emerald-700 font-semibold mt-0.5">Disponible</div>
                  </button>
                ))}
              </div>
            )
          ) : ordenesDestino.length === 0 ? (
            <div className="py-10 text-center text-xs text-zinc-500">
              No hay otras cuentas abiertas para unir.
            </div>
          ) : (
            <div className="space-y-2">
              <p className="text-[11px] text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2">
                Todos los ítems de <b>{origenLabel}</b> se transferirán a la cuenta destino y la cuenta origen quedará liberada.
              </p>
              {ordenesDestino.map((ord, idx) => (
                <button
                  key={ord.id}
                  type="button"
                  disabled={busyAction}
                  onClick={() => void onUnirMesas(ord)}
                  className={`w-full p-3 rounded-xl border flex items-center justify-between text-left transition-all cursor-pointer ${
                    idx === selectedIdx
                      ? 'border-blue-600 bg-blue-50 ring-2 ring-blue-600/20'
                      : 'border-zinc-200 hover:border-zinc-400 bg-white'
                  }`}
                >
                  <div>
                    <div className="text-xs font-extrabold text-zinc-900">
                      {ord.mesa_numero ? `Mesa ${ord.mesa_numero}` : `${ord.canal_venta} ${ord.consecutivo}`}
                    </div>
                    <div className="text-[10px] text-zinc-500">
                      {ord.consecutivo} · {ord.items?.length || 0} ítem(s)
                      {ord.mesero_nombre ? ` · Mesero: ${ord.mesero_nombre}` : ''}
                    </div>
                  </div>
                  <div className="text-xs font-black text-zinc-900 tabular-nums">
                    {formatMoney(Number(ord.gran_total || 0))}
                  </div>
                </button>
              ))}
            </div>
          )}
        </div>

        <div className="px-4 py-2.5 border-t border-zinc-200 bg-zinc-50 flex items-center justify-between text-[10px] text-zinc-500">
          <span>↑↓ Navegar · Tab Cambiar pestaña · Enter Confirmar · Esc Cerrar</span>
          <button
            type="button"
            onClick={onClose}
            className="px-3 py-1 rounded-lg border border-zinc-300 bg-white text-zinc-700 font-semibold cursor-pointer"
          >
            Cancelar
          </button>
        </div>
      </div>
    </div>
  );
}

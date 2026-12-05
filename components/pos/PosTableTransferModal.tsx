'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowRightLeft, Merge, Unlink, X } from 'lucide-react';
import { useElianaNavLayer } from '@/components/ui/ElianaModalScope';
import { formatMoney } from '@/lib/formatters';
import {
  formatOrdenMesasLabel,
  getContiguousTableAnalysis,
  getOrdenMesaNumeros,
} from '@/lib/posContiguousTables';
import type { PosMesa, PosOrden } from './types';

interface PosTableTransferModalProps {
  ordenActiva: PosOrden;
  mesas: PosMesa[];
  ordenesAbiertas: PosOrden[];
  initialTab?: 'MOVER' | 'UNIR';
  busyAction: boolean;
  onClose: () => void;
  onMoverMesa: (mesaDestino: PosMesa) => Promise<void>;
  onUnirMesaContigua: (mesaContigua: PosMesa) => Promise<void>;
  onSepararMesaContigua: (mesaSeparar: PosMesa) => Promise<void>;
}

export default function PosTableTransferModal({
  ordenActiva,
  mesas,
  ordenesAbiertas,
  initialTab = 'MOVER',
  busyAction,
  onClose,
  onMoverMesa,
  onUnirMesaContigua,
  onSepararMesaContigua,
}: PosTableTransferModalProps) {
  const [tab, setTab] = useState<'MOVER' | 'UNIR'>(initialTab);
  const [selectedIdx, setSelectedIdx] = useState(0);
  const modalRootRef = useRef<HTMLDivElement | null>(null);

  useElianaNavLayer({
    active: true,
    containerRef: modalRootRef,
    priority: 25,
    onEscape: onClose,
    autoFocusOnOpen: false,
    trapArrows: false,
  });

  useEffect(() => {
    setTab(initialTab);
  }, [initialTab]);

  const occupiedNums = useMemo(
    () => getOrdenMesaNumeros(ordenActiva, mesas),
    [ordenActiva, mesas]
  );

  const mesasLibres = useMemo(
    () =>
      mesas.filter(
        (m) =>
          m.estado === 'LIBRE' &&
          !occupiedNums.includes(m.numero) &&
          !ordenesAbiertas.some((o) => getOrdenMesaNumeros(o, mesas).includes(m.numero))
      ),
    [mesas, occupiedNums, ordenesAbiertas]
  );

  const contiguousAnalysis = useMemo(
    () => getContiguousTableAnalysis(ordenActiva, mesas),
    [ordenActiva, mesas]
  );

  const activeListLength =
    tab === 'MOVER' ? mesasLibres.length : contiguousAnalysis.contiguousCandidates.length;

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
      if (e.key === 'ArrowDown' || e.key === 'ArrowRight') {
        e.preventDefault();
        setSelectedIdx((i) => Math.min(activeListLength - 1, i + 1));
      } else if (e.key === 'ArrowUp' || e.key === 'ArrowLeft') {
        e.preventDefault();
        setSelectedIdx((i) => Math.max(0, i - 1));
      } else if (e.key === 'Enter' && !busyAction) {
        e.preventDefault();
        if (tab === 'MOVER' && mesasLibres[selectedIdx]) {
          void onMoverMesa(mesasLibres[selectedIdx]);
        } else if (tab === 'UNIR' && contiguousAnalysis.contiguousCandidates[selectedIdx]) {
          void onUnirMesaContigua(contiguousAnalysis.contiguousCandidates[selectedIdx].mesa);
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    activeListLength,
    busyAction,
    contiguousAnalysis.contiguousCandidates,
    mesasLibres,
    onClose,
    onMoverMesa,
    onUnirMesaContigua,
    selectedIdx,
    tab,
  ]);

  const origenLabel =
    occupiedNums.length > 0
      ? formatOrdenMesasLabel(ordenActiva, mesas)
      : ordenActiva.canal_venta === 'DOMICILIO'
        ? `Domicilio ${ordenActiva.consecutivo}`
        : `Mostrador ${ordenActiva.consecutivo}`;

  return (
    <div
      ref={modalRootRef}
      data-pos-modal="true"
      data-testid="pos-table-transfer-modal"
      className="fixed inset-0 z-[9995] bg-zinc-950/55 backdrop-blur-[1px] flex items-center justify-center p-4"
    >
      <div className="bg-white border border-zinc-300 max-w-2xl w-full overflow-hidden flex flex-col max-h-[88vh]">
        <div className="px-5 py-3.5 border-b border-zinc-200 flex items-center justify-between bg-zinc-50">
          <div>
            <h3 className="font-mono text-xs font-black uppercase tracking-[0.1em] text-zinc-950">
              Mover de Mesa o Unir Mesas Contiguas
            </h3>
            <p className="text-[11px] text-zinc-500 mt-0.5">
              Ticket: <b className="text-zinc-900">{origenLabel}</b> ({ordenActiva.consecutivo}) · Total{' '}
              <span className="font-mono font-bold text-zinc-900">
                {formatMoney(Number(ordenActiva.gran_total || 0))}
              </span>
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 border border-zinc-300 bg-white hover:bg-zinc-100 text-zinc-700 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Tira segmentada 1px de Tabs */}
        <div className="grid grid-cols-2 border-b border-zinc-300 bg-white divide-x divide-zinc-300">
          <button
            type="button"
            data-testid="transfer-tab-MOVER"
            onClick={() => setTab('MOVER')}
            className={`py-2.5 px-3 font-mono text-[10.5px] font-bold uppercase tracking-[0.08em] flex items-center justify-center gap-2 cursor-pointer transition-colors ${
              tab === 'MOVER'
                ? 'bg-zinc-900 text-white'
                : 'bg-white text-zinc-700 hover:bg-zinc-50'
            }`}
          >
            <ArrowRightLeft className="w-3.5 h-3.5" />
            <span>Mover de Mesa ({mesasLibres.length})</span>
            <span className="opacity-70 text-[9.5px]">ALT+V</span>
          </button>
          <button
            type="button"
            data-testid="transfer-tab-UNIR"
            onClick={() => setTab('UNIR')}
            className={`py-2.5 px-3 font-mono text-[10.5px] font-bold uppercase tracking-[0.08em] flex items-center justify-center gap-2 cursor-pointer transition-colors ${
              tab === 'UNIR'
                ? 'bg-zinc-900 text-white'
                : 'bg-white text-zinc-700 hover:bg-zinc-50'
            }`}
          >
            <Merge className="w-3.5 h-3.5" />
            <span>Unir con Mesa Contigua ({contiguousAnalysis.contiguousCandidates.length})</span>
            <span className="opacity-70 text-[9.5px]">ALT+U</span>
          </button>
        </div>

        <div className="p-4 overflow-y-auto flex-1 space-y-3 bg-white">
          {tab === 'MOVER' ? (
            mesasLibres.length === 0 ? (
              <div className="py-10 text-center text-xs text-zinc-500 border border-zinc-200 bg-zinc-50">
                No hay mesas libres disponibles en este momento.
              </div>
            ) : (
              <>
                {occupiedNums.length > 1 && (
                  <div className="text-[11px] text-amber-800 bg-amber-50 border border-amber-200 px-3 py-2">
                    Este ticket ocupa actualmente <b>{origenLabel}</b>. Al moverlo, todas esas mesas quedarán libres.
                  </div>
                )}
                <div className="border-t border-l border-zinc-300 grid grid-cols-2 sm:grid-cols-4">
                  {mesasLibres.map((mesa, idx) => (
                    <button
                      key={mesa.id}
                      type="button"
                      data-testid={`mover-mesa-btn-${mesa.numero}`}
                      disabled={busyAction}
                      onClick={() => void onMoverMesa(mesa)}
                      className={`p-3 border-r border-b border-zinc-300 text-left transition-colors cursor-pointer ${
                        idx === selectedIdx
                          ? 'bg-blue-50 shadow-[inset_0_0_0_2px_#2563EB]'
                          : 'bg-white hover:bg-zinc-50'
                      }`}
                    >
                      <div className="text-xs font-extrabold text-zinc-900">{mesa.nombre}</div>
                      <div className="font-mono text-[10px] text-zinc-500 mt-0.5">{mesa.zona}</div>
                      <div className="font-mono text-[10px] text-emerald-700 font-bold mt-1 uppercase">
                        Disponible
                      </div>
                    </button>
                  ))}
                </div>
              </>
            )
          ) : occupiedNums.length === 0 ? (
            <div className="py-10 px-4 text-center text-xs text-zinc-600 border border-zinc-200 bg-zinc-50 space-y-2">
              <div className="font-bold text-zinc-900">Este ticket aún está en Mostrador / Domicilio</div>
              <p>Asigna primero una mesa (<b>Alt+S</b> o pestaña <b>Mover de Mesa</b>) para poder unirlo con su mesa contigua.</p>
            </div>
          ) : (
            <div className="space-y-3">
              {/* Bloque actual de mesas ocupadas por el ticket */}
              <div className="border border-zinc-300 bg-zinc-50 p-3 flex flex-wrap items-center justify-between gap-2">
                <div>
                  <div className="font-mono text-[10px] font-bold uppercase tracking-[0.1em] text-zinc-500">
                    ZONA: {contiguousAnalysis.currentZone} · OCUPADAS POR ESTE TICKET
                  </div>
                  <div className="text-sm font-black text-zinc-950 mt-0.5">
                    {formatOrdenMesasLabel(ordenActiva, mesas)}
                  </div>
                </div>
                {contiguousAnalysis.detachableEdgeMesas.length > 0 && (
                  <div className="flex items-center gap-1.5 flex-wrap">
                    {contiguousAnalysis.detachableEdgeMesas.map((edge) => (
                      <button
                        key={edge.id}
                        type="button"
                        data-testid={`separar-mesa-btn-${edge.numero}`}
                        disabled={busyAction}
                        onClick={() => void onSepararMesaContigua(edge)}
                        className="px-2.5 py-1.5 border border-zinc-300 bg-white hover:bg-red-50 text-xs font-bold text-red-700 inline-flex items-center gap-1 cursor-pointer"
                      >
                        <Unlink className="w-3.5 h-3.5" />
                        <span>Separar {edge.nombre}</span>
                      </button>
                    ))}
                  </div>
                )}
              </div>

              <p className="text-[11px] bg-sky-50 border border-sky-200 text-sky-950 px-3 py-2">
                Solo puedes unir <b>mesas contiguas inmediatas</b> de la misma zona (sin mesas de por medio). Ambas mesas quedarán ocupadas con este ticket.
              </p>

              {contiguousAnalysis.contiguousCandidates.length === 0 ? (
                <div className="py-8 text-center text-xs text-zinc-500 border border-zinc-200">
                  No hay más mesas contiguas disponibles en {contiguousAnalysis.currentZone}.
                </div>
              ) : (
                <div className="border-t border-l border-zinc-300 grid grid-cols-1 sm:grid-cols-2">
                  {contiguousAnalysis.contiguousCandidates.map((cand, idx) => {
                    const ordVecina = cand.mesa.orden_activa;
                    return (
                      <button
                        key={cand.mesa.id}
                        type="button"
                        data-testid={`unir-contigua-btn-${cand.mesa.numero}`}
                        disabled={busyAction}
                        onClick={() => void onUnirMesaContigua(cand.mesa)}
                        className={`p-3.5 border-r border-b border-zinc-300 text-left flex items-center justify-between gap-2 cursor-pointer transition-colors ${
                          idx === selectedIdx
                            ? 'bg-blue-50 shadow-[inset_0_0_0_2px_#2563EB]'
                            : 'bg-white hover:bg-zinc-50'
                        }`}
                      >
                        <div>
                          <div className="flex items-center gap-2">
                            <span className="text-sm font-black text-zinc-950">{cand.mesa.nombre}</span>
                            <span className="font-mono text-[9.5px] px-1.5 py-0.5 border border-zinc-300 bg-zinc-100 text-zinc-700 uppercase font-bold">
                              {cand.side === 'PREV' ? '← Anterior' : 'Siguiente →'}
                            </span>
                          </div>
                          <div className="text-[11px] mt-1 font-semibold">
                            {cand.occupiedByOtherOrder ? (
                              <span className="text-amber-800">
                                Ocupada ({ordVecina?.consecutivo || 'otra cuenta'}) · Fusiona y une mesas
                              </span>
                            ) : (
                              <span className="text-emerald-700">Contigua Libre · Ocupar ambas con este ticket</span>
                            )}
                          </div>
                        </div>
                        <span className="font-mono text-[10px] font-bold uppercase px-2 py-1 border border-zinc-300 bg-zinc-900 text-white shrink-0">
                          Unir
                        </span>
                      </button>
                    );
                  })}
                </div>
              )}

              {contiguousAnalysis.nonContiguousInZone.length > 0 && (
                <div className="text-[10.5px] text-zinc-500 font-mono pt-1">
                  Bloqueadas por no ser contiguas:{' '}
                  {contiguousAnalysis.nonContiguousInZone.map((m) => m.nombre).join(', ')}
                </div>
              )}
            </div>
          )}
        </div>

        <div className="px-4 py-2.5 border-t border-zinc-200 bg-zinc-50 flex items-center justify-between font-mono text-[10px] text-zinc-500 uppercase">
          <span>↑↓←→ Navegar · Tab Cambiar Tab · Enter Confirmar · Esc Cerrar</span>
          <button
            type="button"
            onClick={onClose}
            className="px-3 py-1 border border-zinc-300 bg-white text-zinc-800 font-bold cursor-pointer"
          >
            Cancelar
          </button>
        </div>
      </div>
    </div>
  );
}

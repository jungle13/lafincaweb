'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Check, ChevronLeft, ChevronRight, Layers, X } from 'lucide-react';
import { formatMoney } from '@/lib/formatters';
import type { ComponenteCompuestoElegido, PosProductoGrupoOpcion, ProductoVenta } from './types';

interface PosCompoundWizardModalProps {
  producto: ProductoVenta;
  busyAction: boolean;
  onClose: () => void;
  onConfirm: (payload: {
    producto: ProductoVenta;
    cantidad: number;
    precioUnitario: number;
    notasComanda: string;
    componentes: ComponenteCompuestoElegido[];
  }) => Promise<void>;
}

export function buildCompoundSummaryNote(
  componentes: ComponenteCompuestoElegido[],
  extraNote: string
): string {
  const parts = componentes.map((c) => `${c.grupo}: ${c.opcion}`);
  const summary = parts.length > 0 ? `[${parts.join(' | ')}]` : '';
  const cleanExtra = extraNote.trim();
  if (summary && cleanExtra) return `${summary} ${cleanExtra}`;
  return summary || cleanExtra;
}

export function calculateCompoundUnitPrice(
  basePrice: number,
  componentes: ComponenteCompuestoElegido[]
): number {
  const extras = componentes.reduce((acc, c) => acc + Number(c.precio_adicional || 0), 0);
  return Math.max(0, Number(basePrice || 0) + extras);
}

export default function PosCompoundWizardModal({
  producto,
  busyAction,
  onClose,
  onConfirm,
}: PosCompoundWizardModalProps) {
  const grupos = useMemo(
    () =>
      [...(producto.grupos_compuesto || [])]
        .sort((a, b) => a.orden - b.orden)
        .map((g) => ({
          ...g,
          opciones: [...(g.opciones || [])]
            .filter((o) => o.disponible !== false)
            .sort((a, b) => a.orden - b.orden),
        }))
        .filter((g) => g.opciones.length > 0),
    [producto.grupos_compuesto]
  );

  // step === grupos.length representa el paso final de Confirmación
  const modalRef = useRef<HTMLDivElement | null>(null);
  const [step, setStep] = useState(0);
  const [highlightedOptIdx, setHighlightedOptIdx] = useState(0);
  const [selections, setSelections] = useState<Record<string, ComponenteCompuestoElegido>>({});
  const [cantidad, setCantidad] = useState(1);
  const [extraNote, setExtraNote] = useState('');
  const [customPrice, setCustomPrice] = useState<string>(String(Number(producto.precio_total || 0)));

  useEffect(() => {
    modalRef.current?.focus();
  }, []);

  const isSummaryStep = step >= grupos.length;
  const currentGrupo = !isSummaryStep ? grupos[step] : null;

  const chosenList = useMemo(() => {
    return grupos
      .map((g) => selections[g.id])
      .filter((c): c is ComponenteCompuestoElegido => Boolean(c));
  }, [grupos, selections]);

  const computedUnitPrice = useMemo(() => {
    if (producto.precio_editable_pos) {
      const parsed = Number(customPrice);
      const extras = chosenList.reduce((acc, c) => acc + Number(c.precio_adicional || 0), 0);
      return Number.isFinite(parsed) && parsed >= 0
        ? parsed + extras
        : calculateCompoundUnitPrice(producto.precio_total, chosenList);
    }
    return calculateCompoundUnitPrice(producto.precio_total, chosenList);
  }, [chosenList, customPrice, producto.precio_editable_pos, producto.precio_total]);

  const selectOptionAndAdvance = (grupoId: string, grupoNombre: string, opt: PosProductoGrupoOpcion) => {
    const nextItem: ComponenteCompuestoElegido = {
      grupo: grupoNombre,
      opcion: opt.nombre,
      producto_ref_id: opt.producto_ref_id ?? null,
      precio_adicional: Number(opt.precio_adicional || 0),
    };
    setSelections((prev) => ({ ...prev, [grupoId]: nextItem }));
    setHighlightedOptIdx(0);
    setStep((s) => Math.min(grupos.length, s + 1));
  };

  const handleConfirm = async () => {
    if (busyAction) return;
    await onConfirm({
      producto,
      cantidad,
      precioUnitario: computedUnitPrice,
      notasComanda: buildCompoundSummaryNote(chosenList, extraNote),
      componentes: chosenList,
    });
  };

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const isModalInput =
        Boolean(target && modalRef.current?.contains(target)) &&
        (target?.tagName === 'INPUT' || target?.tagName === 'TEXTAREA');

      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        onClose();
        return;
      }

      if (isModalInput) {
        if (e.key === 'Enter' && isSummaryStep) {
          e.preventDefault();
          e.stopPropagation();
          void handleConfirm();
        }
        return;
      }

      if (!isSummaryStep && currentGrupo) {
        if (/^[1-9]$/.test(e.key)) {
          const idx = Number(e.key) - 1;
          const opt = currentGrupo.opciones[idx];
          if (opt) {
            e.preventDefault();
            e.stopPropagation();
            selectOptionAndAdvance(currentGrupo.id, currentGrupo.nombre, opt);
          }
          return;
        }
        if (e.key === 'ArrowDown') {
          e.preventDefault();
          e.stopPropagation();
          setHighlightedOptIdx((i) => Math.min(currentGrupo.opciones.length - 1, i + 1));
          return;
        }
        if (e.key === 'ArrowUp') {
          e.preventDefault();
          e.stopPropagation();
          setHighlightedOptIdx((i) => Math.max(0, i - 1));
          return;
        }
        if (e.key === 'Enter') {
          e.preventDefault();
          e.stopPropagation();
          const opt = currentGrupo.opciones[highlightedOptIdx];
          if (opt) {
            selectOptionAndAdvance(currentGrupo.id, currentGrupo.nombre, opt);
          }
          return;
        }
      } else if (isSummaryStep && e.key === 'Enter') {
        e.preventDefault();
        e.stopPropagation();
        void handleConfirm();
        return;
      }

      if ((e.key === 'Backspace' || e.key === 'ArrowLeft') && step > 0) {
        e.preventDefault();
        e.stopPropagation();
        setStep((s) => Math.max(0, s - 1));
      }
    };

    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  });

  return (
    <div className="fixed inset-0 z-[9995] bg-zinc-950/55 backdrop-blur-[1px] flex items-center justify-center p-4">
      <div
        ref={modalRef}
        tabIndex={-1}
        className="bg-white rounded-2xl border border-zinc-300 max-w-xl w-full shadow-2xl overflow-hidden flex flex-col max-h-[90vh] outline-none"
      >
        <div className="px-5 py-3.5 border-b border-zinc-200 flex items-center justify-between bg-zinc-50">
          <div className="flex items-center gap-2.5">
            <div className="p-2 rounded-xl bg-amber-100 text-amber-800">
              <Layers className="w-4 h-4" />
            </div>
            <div>
              <h3 className="text-sm font-black text-zinc-950">{producto.nombre}</h3>
              <p className="text-[11px] text-zinc-500">
                Arma el plato paso a paso · Base {formatMoney(Number(producto.precio_total || 0))}
              </p>
            </div>
          </div>
          <button type="button" onClick={onClose} className="p-1.5 rounded-lg hover:bg-zinc-200 text-zinc-500 cursor-pointer">
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Barra de Pasos */}
        <div className="px-4 py-2.5 border-b border-zinc-200 bg-white flex items-center gap-1.5 overflow-x-auto">
          {grupos.map((g, idx) => {
            const chosen = selections[g.id];
            const active = idx === step;
            return (
              <button
                key={g.id}
                type="button"
                onClick={() => setStep(idx)}
                className={`px-2.5 py-1.5 rounded-lg text-[11px] font-bold whitespace-nowrap border cursor-pointer transition-colors ${
                  active
                    ? 'bg-zinc-900 text-white border-zinc-900'
                    : chosen
                      ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                      : 'bg-zinc-50 text-zinc-500 border-zinc-200'
                }`}
              >
                {idx + 1}. {g.nombre}
                {chosen ? `: ${chosen.opcion}` : ''}
              </button>
            );
          })}
          <button
            type="button"
            onClick={() => setStep(grupos.length)}
            className={`px-2.5 py-1.5 rounded-lg text-[11px] font-bold whitespace-nowrap border cursor-pointer transition-colors ${
              isSummaryStep
                ? 'bg-blue-600 text-white border-blue-600'
                : 'bg-zinc-50 text-zinc-500 border-zinc-200'
            }`}
          >
            Confirmar
          </button>
        </div>

        {/* Contenido del Paso */}
        <div className="p-5 overflow-y-auto flex-1">
          {!isSummaryStep && currentGrupo ? (
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <h4 className="text-sm font-black text-zinc-900">
                  Elige {currentGrupo.nombre}
                </h4>
                <span className="text-[11px] text-zinc-500">
                  Presiona tecla <b>1–{Math.min(9, currentGrupo.opciones.length)}</b> o haz clic
                </span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                {currentGrupo.opciones.map((opt, idx) => {
                  const isSelected = selections[currentGrupo.id]?.opcion === opt.nombre;
                  const isHighlighted = idx === highlightedOptIdx;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => selectOptionAndAdvance(currentGrupo.id, currentGrupo.nombre, opt)}
                      className={`p-3.5 rounded-xl border text-left flex items-center justify-between gap-2 transition-all cursor-pointer ${
                        isSelected
                          ? 'border-emerald-600 bg-emerald-50 ring-2 ring-emerald-500/20'
                          : isHighlighted
                            ? 'border-blue-600 bg-blue-50'
                            : 'border-zinc-200 hover:border-zinc-400 bg-white'
                      }`}
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <span className="w-6 h-6 rounded-lg bg-zinc-900 text-white text-xs font-black flex items-center justify-center shrink-0">
                          {idx + 1}
                        </span>
                        <span className="text-xs font-extrabold text-zinc-900 truncate">
                          {opt.nombre}
                        </span>
                      </div>
                      {Number(opt.precio_adicional || 0) > 0 && (
                        <span className="text-[11px] font-bold text-amber-700 shrink-0">
                          +{formatMoney(Number(opt.precio_adicional))}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            </div>
          ) : (
            <div className="space-y-4">
              <div className="bg-zinc-50 border border-zinc-200 rounded-xl p-3.5 space-y-2">
                <div className="text-[11px] font-bold text-zinc-500 uppercase">Resumen del Armado</div>
                {chosenList.length === 0 ? (
                  <div className="text-xs text-zinc-500">Sin componentes seleccionados.</div>
                ) : (
                  <div className="space-y-1">
                    {chosenList.map((c) => (
                      <div key={c.grupo} className="flex items-center justify-between text-xs">
                        <span className="text-zinc-600 font-semibold">{c.grupo}:</span>
                        <span className="font-extrabold text-zinc-950">
                          {c.opcion}
                          {Number(c.precio_adicional || 0) > 0
                            ? ` (+${formatMoney(Number(c.precio_adicional || 0))})`
                            : ''}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-bold text-zinc-600 mb-1">Cantidad</label>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setCantidad((q) => Math.max(1, q - 1))}
                      className="w-9 h-9 rounded-lg border border-zinc-300 font-bold text-sm cursor-pointer"
                    >
                      -
                    </button>
                    <span className="flex-1 text-center font-black text-sm tabular-nums">{cantidad}</span>
                    <button
                      type="button"
                      onClick={() => setCantidad((q) => q + 1)}
                      className="w-9 h-9 rounded-lg border border-zinc-300 font-bold text-sm cursor-pointer"
                    >
                      +
                    </button>
                  </div>
                </div>

                <div>
                  <label className="block text-[11px] font-bold text-zinc-600 mb-1">
                    Precio Unitario {producto.precio_editable_pos ? '(Editable)' : '(Fijo)'}
                  </label>
                  {producto.precio_editable_pos ? (
                    <input
                      type="number"
                      min={0}
                      step={500}
                      value={customPrice}
                      onChange={(e) => setCustomPrice(e.target.value)}
                      className="w-full px-3 py-2 rounded-lg border border-zinc-300 text-sm font-black tabular-nums"
                    />
                  ) : (
                    <div className="w-full px-3 py-2 rounded-lg border border-zinc-200 bg-zinc-100 text-sm font-black tabular-nums text-zinc-900">
                      {formatMoney(computedUnitPrice)}
                    </div>
                  )}
                </div>
              </div>

              <div>
                <label className="block text-[11px] font-bold text-zinc-600 mb-1">
                  Observación adicional para cocina (opcional)
                </label>
                <input
                  type="text"
                  value={extraNote}
                  onChange={(e) => setExtraNote(e.target.value)}
                  placeholder="Ej: Sin cilantro, poca sal..."
                  className="w-full px-3 py-2 rounded-lg border border-zinc-300 text-xs"
                />
              </div>
            </div>
          )}
        </div>

        <div className="px-5 py-3 border-t border-zinc-200 bg-zinc-50 flex items-center justify-between">
          <button
            type="button"
            disabled={step === 0}
            onClick={() => setStep((s) => Math.max(0, s - 1))}
            className="px-3 py-2 rounded-xl border border-zinc-300 bg-white disabled:opacity-40 text-xs font-semibold flex items-center gap-1 cursor-pointer"
          >
            <ChevronLeft className="w-3.5 h-3.5" />
            Anterior
          </button>

          {!isSummaryStep ? (
            <button
              type="button"
              onClick={() => setStep((s) => Math.min(grupos.length, s + 1))}
              className="px-4 py-2 rounded-xl bg-zinc-900 text-white text-xs font-bold flex items-center gap-1 cursor-pointer"
            >
              Saltar / Siguiente
              <ChevronRight className="w-3.5 h-3.5" />
            </button>
          ) : (
            <button
              type="button"
              disabled={busyAction}
              onClick={() => void handleConfirm()}
              className="px-5 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer"
            >
              <Check className="w-4 h-4" />
              {busyAction
                ? 'Agregando...'
                : `Agregar al Pedido (${formatMoney(computedUnitPrice * cantidad)})`}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

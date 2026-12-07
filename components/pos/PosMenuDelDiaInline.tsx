'use client';

import React, { useMemo, useState } from 'react';
import { Check, RotateCcw, Search, X } from 'lucide-react';
import { formatMoney } from '@/lib/formatters';
import {
  getMenuDelDiaItems,
  MENU_DEL_DIA_STEPS,
  PRINCIPIO_QUICK_TAGS,
  SIN_SOPA_VIRTUAL_ID,
  type MenuDelDiaStep,
} from '@/lib/menuDelDiaClassifier';
import type { ProductoVenta } from '@/components/pos/types';

interface PosMenuDelDiaInlineProps {
  productos: ProductoVenta[];
  isDark?: boolean;
  showSearchInput?: boolean;
  externalQuery?: string;
  step?: MenuDelDiaStep;
  onStepChange?: (nextStep: MenuDelDiaStep) => void;
  completedSteps?: Partial<Record<MenuDelDiaStep, string>>;
  completedBanner?: string | null;
  onReset?: () => void;
  isStepBarFocused?: boolean;
  isGridFocused?: boolean;
  focusedItemIndex?: number;
  itemBtnRefs?: React.MutableRefObject<Array<HTMLButtonElement | null>>;
  onItemFocusChange?: (idx: number) => void;
  onSelectProduct: (producto: ProductoVenta) => void;
  onSelectPrincipioTag?: (tag: string) => void;
}

export default function PosMenuDelDiaInline({
  productos,
  isDark = false,
  showSearchInput = true,
  externalQuery,
  step: controlledStep,
  onStepChange,
  completedSteps: controlledCompleted,
  completedBanner: controlledBanner,
  onReset,
  isStepBarFocused = false,
  isGridFocused = false,
  focusedItemIndex = 0,
  itemBtnRefs,
  onItemFocusChange,
  onSelectProduct,
  onSelectPrincipioTag,
}: PosMenuDelDiaInlineProps) {
  const [internalStep, setInternalStep] = useState<MenuDelDiaStep>('PROTEINA');
  const [internalCompleted, setInternalCompleted] = useState<Partial<Record<MenuDelDiaStep, string>>>({});
  const [internalQuery, setInternalQuery] = useState('');
  const [internalBanner, setInternalBanner] = useState<string | null>(null);

  const step = controlledStep ?? internalStep;
  const completedSteps = controlledCompleted ?? internalCompleted;
  const completedBanner = controlledBanner !== undefined ? controlledBanner : internalBanner;
  const effectiveQuery = externalQuery !== undefined ? externalQuery : internalQuery;

  const setStep = (next: MenuDelDiaStep) => {
    if (onStepChange) onStepChange(next);
    else setInternalStep(next);
  };

  const currentMeta = useMemo(
    () => MENU_DEL_DIA_STEPS.find((s) => s.id === step) || MENU_DEL_DIA_STEPS[0],
    [step]
  );

  const { suggestions, extraMatches } = useMemo(
    () => getMenuDelDiaItems(productos, step, effectiveQuery),
    [productos, step, effectiveQuery]
  );

  const handlePick = (prod: ProductoVenta) => {
    onSelectProduct(prod);
    if (externalQuery === undefined) setInternalQuery('');

    if (!controlledStep && !onStepChange) {
      setInternalCompleted((prev) => ({ ...prev, [step]: prod.nombre }));
      if (step === 'PROTEINA') {
        setInternalBanner(null);
        setInternalStep('PRINCIPIO');
      } else if (step === 'PRINCIPIO') {
        setInternalBanner(null);
        setInternalStep('SOPA');
      } else {
        setInternalBanner(
          `Menú del Día agregado (${internalCompleted.PROTEINA || 'Proteína'} · ${internalCompleted.PRINCIPIO || 'Principio'} · ${prod.nombre})`
        );
        setInternalCompleted({});
        setInternalStep('PROTEINA');
        setTimeout(() => setInternalBanner(null), 3200);
      }
    }
  };

  const handleReset = () => {
    if (onReset) {
      onReset();
      return;
    }
    setInternalStep('PROTEINA');
    setInternalCompleted({});
    setInternalQuery('');
    setInternalBanner(null);
  };

  const borderCls = isDark ? 'border-[#2E2E38]' : 'border-zinc-300';
  const surfaceCls = isDark ? 'bg-[#141419] text-[#F4F4F6]' : 'bg-white text-zinc-900';
  const panelCls = isDark ? 'bg-[#1B1B22] text-[#A1A1AA]' : 'bg-zinc-50 text-zinc-600';
  const inputCls = isDark
    ? 'bg-[#09090B] border-[#2E2E38] text-[#F4F4F6] placeholder:text-[#71717A]'
    : 'bg-white border-zinc-300 text-zinc-900 placeholder:text-zinc-400';

  return (
    <div className="flex flex-col h-full min-h-0">
      {/* Cabecera de 3 pasos dentro del mismo contenedor */}
      <div className={`p-2 border-b ${borderCls} ${surfaceCls} space-y-2 shrink-0`}>
        <div className="flex items-center gap-1.5">
          <div
            className={`flex-1 grid grid-cols-3 border ${
              isStepBarFocused ? 'border-blue-600 shadow-[0_0_0_2px_rgba(37,99,235,0.25)]' : borderCls
            } divide-x ${isDark ? 'divide-[#2E2E38]' : 'divide-zinc-300'}`}
          >
            {MENU_DEL_DIA_STEPS.map((s) => {
              const active = step === s.id;
              const pickedName = completedSteps[s.id];
              return (
                <button
                  key={s.id}
                  type="button"
                  onClick={() => setStep(s.id)}
                  className={`px-2 py-1.5 text-left transition-colors cursor-pointer min-w-0 ${
                    active
                      ? isStepBarFocused
                        ? 'bg-blue-600 text-white shadow-[inset_0_0_0_2px_#1E40AF]'
                        : 'bg-[#1D4ED8] text-white'
                      : pickedName
                        ? isDark
                          ? 'bg-emerald-950/50 text-emerald-300'
                          : 'bg-emerald-50 text-emerald-900'
                        : panelCls
                  }`}
                >
                  <div className="flex items-center justify-between gap-1 font-mono text-[9.5px] font-bold uppercase tracking-[0.06em]">
                    <span className="truncate">
                      {s.stepNum}. {s.label}
                    </span>
                    {pickedName && <Check className="w-3 h-3 shrink-0" />}
                  </div>
                  {pickedName && (
                    <div className={`text-[10px] truncate mt-0.5 ${active ? 'text-blue-100' : 'opacity-80'}`}>
                      {pickedName}
                    </div>
                  )}
                </button>
              );
            })}
          </div>

          <button
            type="button"
            onClick={handleReset}
            title="Reiniciar paso a paso"
            className={`w-9 h-9 border ${borderCls} ${panelCls} flex items-center justify-center shrink-0 cursor-pointer`}
          >
            <RotateCcw className="w-3.5 h-3.5" />
          </button>
        </div>

        {/* En APK táctil mostramos buscador; en POS Escritorio basta con escribir directo en el teclado */}
        {showSearchInput && (
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-zinc-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={internalQuery}
              onChange={(e) => setInternalQuery(e.target.value)}
              placeholder={currentMeta.placeholder}
              className={`w-full h-8 pl-8 pr-7 border text-xs outline-none ${inputCls}`}
            />
            {internalQuery && (
              <button
                type="button"
                onClick={() => setInternalQuery('')}
                className="absolute right-2 top-1/2 -translate-y-1/2 text-zinc-400 hover:text-zinc-600 cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        )}

        {!showSearchInput && effectiveQuery.trim() && (
          <div className="px-2.5 py-1 border border-blue-200 bg-blue-50 text-blue-800 font-mono text-[10px] font-bold flex items-center justify-between">
            <span>Filtrando: &ldquo;{effectiveQuery}&rdquo;</span>
            <span className="text-[9px] text-blue-600">Enter: agregar · Esc: Todas</span>
          </div>
        )}

        {completedBanner && (
          <div className="px-2.5 py-1.5 border border-emerald-500/40 bg-emerald-500/10 text-emerald-600 font-mono text-[10px] font-bold">
            ✓ {completedBanner}
          </div>
        )}
      </div>

      {/* Cuadrícula de sugerencias + resultados libres */}
      <div className="flex-1 overflow-y-auto p-2">
        {step === 'PRINCIPIO' && (
          <div className={`mb-2.5 p-2 border ${borderCls} ${panelCls}`}>
            <div className="font-mono text-[9.5px] font-bold uppercase tracking-[0.08em] text-amber-700 mb-1.5 flex items-center justify-between">
              <span>Tags rápidos de Principio (sin costo · nota cocina)</span>
              <span className="text-[9px] font-normal text-zinc-400">$0</span>
            </div>
            <div className="flex flex-wrap gap-1">
              {PRINCIPIO_QUICK_TAGS.map((tag) => {
                const isSelected = completedSteps.PRINCIPIO === tag;
                return (
                  <button
                    key={tag}
                    type="button"
                    onClick={() => {
                      if (onSelectPrincipioTag) {
                        onSelectPrincipioTag(tag);
                      } else {
                        onSelectProduct({
                          id: `__PRINCIPIO_TAG_${tag}`,
                          codigo: 'TAG',
                          nombre: tag,
                          categoria: 'ENTRADAS',
                          precio_total: 0,
                          precio_neto: 0,
                          paso_menu_dia: 'PRINCIPIO',
                        });
                      }
                    }}
                    className={`px-2 py-1 text-[11px] font-semibold border cursor-pointer transition-colors ${
                      isSelected
                        ? 'bg-amber-600 text-white border-amber-700'
                        : isDark
                          ? 'bg-[#141419] border-[#2E2E38] text-zinc-200 hover:bg-zinc-800'
                          : 'bg-white border-zinc-300 text-zinc-800 hover:bg-amber-50 hover:border-amber-400'
                    }`}
                  >
                    {tag}
                  </button>
                );
              })}
            </div>
          </div>
        )}
        {suggestions.length > 0 && (
          <>
            <div className="font-mono text-[9.5px] font-bold uppercase tracking-[0.1em] text-zinc-400 px-1 pb-1 flex items-center justify-between">
              <span>
                Sugerencias · {currentMeta.label} ({suggestions.length})
              </span>
              {!showSearchInput && (
                <span className="text-[9px] font-normal text-zinc-400">
                  ↑↓←→ navegar · Escribe para buscar · Esc volver
                </span>
              )}
            </div>
            <div className={`border-t border-l ${borderCls} grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-2 xl:grid-cols-3`}>
              {suggestions.map((p, idx) => {
                const isFocused = isGridFocused && focusedItemIndex === idx;
                const isSinSopa = p.id === SIN_SOPA_VIRTUAL_ID;
                return (
                  <button
                    key={p.id}
                    ref={(el) => {
                      if (itemBtnRefs) itemBtnRefs.current[idx] = el;
                    }}
                    type="button"
                    onClick={() => {
                      onItemFocusChange?.(idx);
                      handlePick(p);
                    }}
                    className={`p-2.5 border-r border-b ${borderCls} text-left flex flex-col justify-between min-h-[78px] cursor-pointer transition ${
                      isFocused
                        ? isDark
                          ? 'bg-blue-950/60 shadow-[inset_0_0_0_2px_#3B82F6] text-white'
                          : 'bg-blue-50/80 shadow-[inset_0_0_0_2px_#2563EB] text-zinc-900'
                        : isSinSopa
                          ? isDark
                            ? 'bg-amber-950/30 text-amber-200 hover:bg-amber-950/50'
                            : 'bg-amber-50/70 text-amber-950 hover:bg-amber-100/70'
                          : `${surfaceCls} hover:opacity-90 active:scale-[0.99]`
                    }`}
                  >
                    <span className="font-semibold text-xs leading-snug line-clamp-2">{p.nombre}</span>
                    <div className="flex items-center justify-between mt-2 gap-1">
                      <span className="text-[10px] font-mono text-zinc-400 truncate">
                        {isSinSopa ? 'Nota cocina' : p.codigo}
                      </span>
                      <span
                        className={`text-xs font-mono font-bold tabular-nums px-1.5 py-0.5 border ${
                          isDark ? 'border-[#2E2E38] bg-[#1B1B22]' : 'border-zinc-200 bg-zinc-100'
                        }`}
                      >
                        {formatMoney(p.precio_total)}
                      </span>
                    </div>
                  </button>
                );
              })}
            </div>
          </>
        )}

        {extraMatches.length > 0 && (
          <div className={suggestions.length > 0 ? 'mt-3' : ''}>
            <div className="font-mono text-[9.5px] font-bold uppercase tracking-[0.1em] text-blue-500 px-1 pb-1">
              Otros insumos del catálogo ({extraMatches.length})
            </div>
            <div className={`border-t border-l ${borderCls} grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-2 xl:grid-cols-3`}>
              {extraMatches.map((p, eIdx) => {
                const flatIdx = suggestions.length + eIdx;
                const isFocused = isGridFocused && focusedItemIndex === flatIdx;
                return (
                  <button
                    key={p.id}
                    ref={(el) => {
                      if (itemBtnRefs) itemBtnRefs.current[flatIdx] = el;
                    }}
                    type="button"
                    onClick={() => {
                      onItemFocusChange?.(flatIdx);
                      handlePick(p);
                    }}
                    className={`p-2.5 border-r border-b ${borderCls} text-left flex flex-col justify-between min-h-[78px] cursor-pointer transition ${
                      isFocused
                        ? isDark
                          ? 'bg-blue-950/60 shadow-[inset_0_0_0_2px_#3B82F6] text-white'
                          : 'bg-blue-50/80 shadow-[inset_0_0_0_2px_#2563EB] text-zinc-900'
                        : `${surfaceCls} hover:opacity-90`
                    }`}
                  >
                    <span className="font-semibold text-xs leading-snug line-clamp-2">{p.nombre}</span>
                    <div className="flex items-center justify-between mt-2 gap-1">
                      <span className="text-[10px] font-mono text-zinc-400 truncate">{p.categoria}</span>
                      <span
                        className={`text-xs font-mono font-bold tabular-nums px-1.5 py-0.5 border ${
                          isDark ? 'border-[#2E2E38] bg-[#1B1B22]' : 'border-zinc-200 bg-zinc-100'
                        }`}
                      >
                        {formatMoney(p.precio_total)}
                      </span>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {suggestions.length === 0 && extraMatches.length === 0 && (
          <div className="py-10 text-center text-xs text-zinc-400">
            No se encontraron productos para &ldquo;{effectiveQuery}&rdquo;.
          </div>
        )}
      </div>
    </div>
  );
}

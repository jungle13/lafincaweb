'use client';

import React, { useMemo, useState } from 'react';
import { Check, RotateCcw, Search, X } from 'lucide-react';
import { formatMoney } from '@/lib/formatters';
import {
  getMenuDelDiaItems,
  MENU_DEL_DIA_STEPS,
  type MenuDelDiaStep,
} from '@/lib/menuDelDiaClassifier';
import type { ProductoVenta } from '@/components/pos/types';

interface PosMenuDelDiaInlineProps {
  productos: ProductoVenta[];
  isDark?: boolean;
  onSelectProduct: (producto: ProductoVenta) => void;
}

export default function PosMenuDelDiaInline({
  productos,
  isDark = false,
  onSelectProduct,
}: PosMenuDelDiaInlineProps) {
  const [step, setStep] = useState<MenuDelDiaStep>('PROTEINA');
  const [completedSteps, setCompletedSteps] = useState<Partial<Record<MenuDelDiaStep, string>>>({});
  const [query, setQuery] = useState('');
  const [completedBanner, setCompletedBanner] = useState<string | null>(null);

  const currentMeta = useMemo(
    () => MENU_DEL_DIA_STEPS.find((s) => s.id === step) || MENU_DEL_DIA_STEPS[0],
    [step]
  );

  const { suggestions, extraMatches } = useMemo(
    () => getMenuDelDiaItems(productos, step, query),
    [productos, step, query]
  );

  const handlePick = (prod: ProductoVenta) => {
    onSelectProduct(prod);
    setQuery('');
    setCompletedSteps((prev) => ({ ...prev, [step]: prod.nombre }));

    if (step === 'PROTEINA') {
      setCompletedBanner(null);
      setStep('PRINCIPIO');
    } else if (step === 'PRINCIPIO') {
      setCompletedBanner(null);
      setStep('SOPA');
    } else {
      setCompletedBanner(`Menú del Día agregado (${completedSteps.PROTEINA || 'Proteína'} · ${completedSteps.PRINCIPIO || 'Principio'} · ${prod.nombre})`);
      setCompletedSteps({});
      setStep('PROTEINA');
      setTimeout(() => setCompletedBanner(null), 3200);
    }
  };

  const handleReset = () => {
    setStep('PROTEINA');
    setCompletedSteps({});
    setQuery('');
    setCompletedBanner(null);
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
          <div className={`flex-1 grid grid-cols-3 border ${borderCls} divide-x ${isDark ? 'divide-[#2E2E38]' : 'divide-zinc-300'}`}>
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
                      ? 'bg-[#1D4ED8] text-white'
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

        {/* Buscador libre dentro del paso actual */}
        <div className="relative">
          <Search className="w-3.5 h-3.5 text-zinc-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={currentMeta.placeholder}
            className={`w-full h-8 pl-8 pr-7 border text-xs outline-none ${inputCls}`}
          />
          {query && (
            <button
              type="button"
              onClick={() => setQuery('')}
              className="absolute right-2 top-1/2 -translate-y-1/2 text-zinc-400 hover:text-zinc-600 cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>

        {completedBanner && (
          <div className="px-2.5 py-1.5 border border-emerald-500/40 bg-emerald-500/10 text-emerald-600 font-mono text-[10px] font-bold">
            ✓ {completedBanner}
          </div>
        )}
      </div>

      {/* Cuadrícula de sugerencias + resultados libres */}
      <div className="flex-1 overflow-y-auto p-2">
        {suggestions.length > 0 && (
          <>
            <div className="font-mono text-[9.5px] font-bold uppercase tracking-[0.1em] text-zinc-400 px-1 pb-1">
              Sugerencias · {currentMeta.label} ({suggestions.length})
            </div>
            <div className={`border-t border-l ${borderCls} grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-2 xl:grid-cols-3`}>
              {suggestions.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => handlePick(p)}
                  className={`p-2.5 border-r border-b ${borderCls} ${surfaceCls} hover:opacity-90 active:scale-[0.99] text-left flex flex-col justify-between min-h-[78px] cursor-pointer transition`}
                >
                  <span className="font-semibold text-xs leading-snug line-clamp-2">{p.nombre}</span>
                  <div className="flex items-center justify-between mt-2 gap-1">
                    <span className="text-[10px] font-mono text-zinc-400 truncate">{p.codigo}</span>
                    <span className={`text-xs font-mono font-bold tabular-nums px-1.5 py-0.5 border ${isDark ? 'border-[#2E2E38] bg-[#1B1B22]' : 'border-zinc-200 bg-zinc-100'}`}>
                      {formatMoney(p.precio_total)}
                    </span>
                  </div>
                </button>
              ))}
            </div>
          </>
        )}

        {extraMatches.length > 0 && (
          <div className="mt-3">
            <div className="font-mono text-[9.5px] font-bold uppercase tracking-[0.1em] text-blue-500 px-1 pb-1">
              Otros insumos del catálogo ({extraMatches.length})
            </div>
            <div className={`border-t border-l ${borderCls} grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-2 xl:grid-cols-3`}>
              {extraMatches.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => handlePick(p)}
                  className={`p-2.5 border-r border-b ${borderCls} ${surfaceCls} hover:opacity-90 text-left flex flex-col justify-between min-h-[78px] cursor-pointer transition`}
                >
                  <span className="font-semibold text-xs leading-snug line-clamp-2">{p.nombre}</span>
                  <div className="flex items-center justify-between mt-2 gap-1">
                    <span className="text-[10px] font-mono text-zinc-400 truncate">{p.categoria}</span>
                    <span className={`text-xs font-mono font-bold tabular-nums px-1.5 py-0.5 border ${isDark ? 'border-[#2E2E38] bg-[#1B1B22]' : 'border-zinc-200 bg-zinc-100'}`}>
                      {formatMoney(p.precio_total)}
                    </span>
                  </div>
                </button>
              ))}
            </div>
          </div>
        )}

        {suggestions.length === 0 && extraMatches.length === 0 && (
          <div className="py-10 text-center text-xs text-zinc-400">
            No se encontraron productos para &ldquo;{query}&rdquo;.
          </div>
        )}
      </div>
    </div>
  );
}

'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Utensils, X } from 'lucide-react';
import { getPrincipioOptionsList } from '@/lib/menuDelDiaClassifier';
import { ensureElementVisibleInScrollContainer } from '@/lib/posScrollVisibility';

interface PosPrincipioSelectorModalProps {
  isOpen: boolean;
  productName?: string;
  isDark?: boolean;
  opcionesPrincipio?: string[];
  onSelect: (tag: string) => void;
  onClose: () => void;
}

export default function PosPrincipioSelectorModal({
  isOpen,
  productName = 'Porc principio',
  isDark = false,
  opcionesPrincipio,
  onSelect,
  onClose,
}: PosPrincipioSelectorModalProps) {
  const [focusedIdx, setFocusedIdx] = useState(0);
  const [filterText, setFilterText] = useState('');
  const [principioRev, setPrincipioRev] = useState(0);
  const btnRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const filterRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    const onUpdated = () => setPrincipioRev((r) => r + 1);
    window.addEventListener('eliana-principios-updated', onUpdated);
    return () => window.removeEventListener('eliana-principios-updated', onUpdated);
  }, []);

  const options = useMemo(() => {
    const base =
      Array.isArray(opcionesPrincipio) && opcionesPrincipio.length > 0
        ? opcionesPrincipio
        : getPrincipioOptionsList();
    const list = [...base, 'Sin Principio'];
    const q = filterText.trim().toLowerCase();
    if (!q) return list;
    return list.filter((o) => o.toLowerCase().includes(q));
  }, [filterText, isOpen, opcionesPrincipio, principioRev]);

  useEffect(() => {
    if (!isOpen) return;
    setFocusedIdx(0);
    setFilterText('');
    setTimeout(() => btnRefs.current[0]?.focus(), 20);
  }, [isOpen]);

  useEffect(() => {
    if (focusedIdx >= options.length) {
      setFocusedIdx(Math.max(0, options.length - 1));
    }
  }, [options.length, focusedIdx]);

  useEffect(() => {
    if (!isOpen) return;
    const cols = typeof window !== 'undefined' && window.innerWidth >= 640 ? 3 : 2;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        onClose();
        return;
      }
      if (options.length === 0) return;
      if (e.key === 'ArrowRight') {
        e.preventDefault();
        e.stopPropagation();
        const next = Math.min(options.length - 1, focusedIdx + 1);
        setFocusedIdx(next);
        ensureElementVisibleInScrollContainer(btnRefs.current[next], { behavior: 'smooth', marginPx: 8 });
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        e.stopPropagation();
        const prev = Math.max(0, focusedIdx - 1);
        setFocusedIdx(prev);
        ensureElementVisibleInScrollContainer(btnRefs.current[prev], { behavior: 'smooth', marginPx: 8 });
      } else if (e.key === 'ArrowDown') {
        e.preventDefault();
        e.stopPropagation();
        const next = Math.min(options.length - 1, focusedIdx + cols);
        setFocusedIdx(next);
        ensureElementVisibleInScrollContainer(btnRefs.current[next], { behavior: 'smooth', marginPx: 8 });
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        e.stopPropagation();
        const prev = Math.max(0, focusedIdx - cols);
        setFocusedIdx(prev);
        ensureElementVisibleInScrollContainer(btnRefs.current[prev], { behavior: 'smooth', marginPx: 8 });
      } else if (e.key === 'Enter') {
        e.preventDefault();
        e.stopPropagation();
        const chosen = options[focusedIdx] || options[0];
        if (chosen) onSelect(chosen);
      } else if (
        e.key.length === 1 &&
        !e.ctrlKey &&
        !e.altKey &&
        !e.metaKey &&
        document.activeElement !== filterRef.current
      ) {
        filterRef.current?.focus();
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [isOpen, options, focusedIdx, onSelect, onClose]);

  if (!isOpen) return null;

  return (
    <div
      data-pos-modal="true"
      className="fixed inset-0 z-[130] bg-black/55 backdrop-blur-[1px] flex items-center justify-center p-4"
      onClick={onClose}
    >
      <div
        className={`w-full max-w-xl border shadow-2xl overflow-hidden ${
          isDark
            ? 'bg-[#141419] border-[#2E2E38] text-[#F4F4F6]'
            : 'bg-white border-zinc-300 text-zinc-900'
        }`}
        onClick={(e) => e.stopPropagation()}
      >
        <div
          className={`px-4 py-3 border-b flex items-center justify-between gap-3 ${
            isDark ? 'border-[#2E2E38] bg-[#1B1B22]' : 'border-zinc-200 bg-zinc-50'
          }`}
        >
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 border border-amber-500/40 bg-amber-500/15 text-amber-600 flex items-center justify-center shrink-0">
              <Utensils className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <h3 className="text-sm font-extrabold uppercase tracking-tight truncate">
                Seleccionar Principio · {productName}
              </h3>
              <p className={`text-[11px] truncate ${isDark ? 'text-zinc-400' : 'text-zinc-500'}`}>
                Usa ↑↓←→ y Enter para adjuntar el principio como nota debajo del ítem
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className={`w-8 h-8 border flex items-center justify-center cursor-pointer ${
              isDark
                ? 'border-[#2E2E38] text-zinc-300 hover:bg-[#23232D]'
                : 'border-zinc-300 text-zinc-600 hover:bg-zinc-100'
            }`}
            title="Cerrar (Esc)"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className={`px-4 pt-3 pb-2 border-b ${isDark ? 'border-[#2E2E38]' : 'border-zinc-100'}`}>
          <input
            ref={filterRef}
            type="text"
            value={filterText}
            onChange={(e) => {
              setFilterText(e.target.value);
              setFocusedIdx(0);
            }}
            placeholder="Escribe para filtrar principio (ej: frijoles, ullucos, garbanzos)..."
            className={`w-full h-9 px-3 border text-xs outline-none ${
              isDark
                ? 'bg-[#09090B] border-[#2E2E38] text-[#F4F4F6] placeholder:text-zinc-500 focus:border-blue-500'
                : 'bg-white border-zinc-300 text-zinc-900 placeholder:text-zinc-400 focus:border-blue-600'
            }`}
          />
        </div>

        <div className="p-4 max-h-[60vh] overflow-y-auto">
          {options.length === 0 ? (
            <div className="py-8 text-center text-xs text-zinc-500">
              No hay principios que coincidan con &ldquo;{filterText}&rdquo;.
            </div>
          ) : (
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
              {options.map((tag, idx) => {
                const isFocused = idx === focusedIdx;
                const isSin = tag === 'Sin Principio';
                return (
                  <button
                    key={tag}
                    ref={(el) => {
                      btnRefs.current[idx] = el;
                    }}
                    type="button"
                    onMouseEnter={() => setFocusedIdx(idx)}
                    onClick={() => onSelect(tag)}
                    className={`p-3 border text-left transition-all cursor-pointer flex flex-col justify-between min-h-[62px] ${
                      isFocused
                        ? isDark
                          ? 'bg-amber-900/50 border-blue-500 shadow-[inset_0_0_0_1px_#3B82F6] text-amber-100'
                          : 'bg-amber-100 border-blue-600 shadow-[inset_0_0_0_1px_#2563EB] text-amber-950'
                        : isSin
                          ? isDark
                            ? 'bg-[#1B1B22] border-[#2E2E38] text-zinc-300 hover:bg-[#23232D]'
                            : 'bg-zinc-50 border-zinc-300 text-zinc-700 hover:bg-zinc-100'
                          : isDark
                            ? 'bg-amber-950/30 border-amber-700/40 text-amber-100 hover:bg-amber-950/50'
                            : 'bg-amber-50/90 border-amber-300/80 text-amber-950 hover:bg-amber-100/80'
                    }`}
                  >
                    <span className="font-bold text-xs leading-snug">{tag}</span>
                    <span
                      className={`font-mono text-[9.5px] uppercase mt-1 ${
                        isFocused
                          ? isDark
                            ? 'text-blue-300'
                            : 'text-blue-700'
                          : isDark
                            ? 'text-amber-300/70'
                            : 'text-amber-800/70'
                      }`}
                    >
                      {isSin ? 'Nota cocina' : 'Principio · Enter'}
                    </span>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
